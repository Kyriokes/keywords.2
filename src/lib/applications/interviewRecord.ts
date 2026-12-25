import "server-only";

import type { Prisma } from "@prisma/client";
import { withProfileLock } from "@/lib/profileLock";
import { hasStorageFor, STORAGE_FULL_MESSAGE, textBytes } from "@/lib/storageQuota";
import { LIMITS, type ActionResult, type ContactInput, type InterviewInput } from "@/lib/validation";
import { changedMeanwhile } from "./changeStatus";
import { recordStatusEvent, type NoteActor } from "./events";
import { canAddInterview, findRepeatedContact, nextRound } from "./interview";
import type { InterviewOutcome } from "./interviewKinds";
import { STATUS_LABELS, isApplicationStatus } from "./status";
import { transitionPatch } from "./transitions";

// Lo que el usuario carga de una entrevista y de las personas de la empresa. Ninguna mira la sesión: quien las llama ya
// sabe de quién es el perfil, y todas filtran por él.

const noApplication = { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." } as const;
const noInterview = { ok: false, code: "NOT_FOUND", message: "La entrevista ya no existe." } as const;
const noContact = { ok: false, code: "NOT_FOUND", message: "El contacto ya no existe." } as const;
const storageFull = { ok: false, code: "STORAGE_FULL", message: STORAGE_FULL_MESSAGE } as const;
const sameTime = {
    ok: false,
    code: "ALREADY_EXISTS",
    message: "Ya hay una entrevista cargada para ese día y esa hora: editá esa.",
} as const;

const interviewBytes = (row: Pick<InterviewInput, "timeZone" | "platform" | "meetingUrl" | "notes">) =>
    textBytes(row.timeZone, row.platform, row.meetingUrl, row.notes);
const contactBytes = (row: Pick<ContactInput, "name" | "company" | "email">) => textBytes(row.name, row.company, row.email);

export interface SavedInterview {
    /** Cómo quedó la postulación. */
    status: string;
    statusChanged: boolean;
    interview: Pick<InterviewInput, "startsAt" | "timeZone" | "round"> & { id: string };
}

/** Por qué no se cargan entrevistas en una postulación que está en ese estado, o null si se puede. */
function statusRefusal(status: string, actor: NoteActor) {
    if (canAddInterview(status)) return null;
    if (actor === "AGENT") {
        const label = isApplicationStatus(status) ? STATUS_LABELS[status] : status;
        const message = `La postulación está en "${label}": ahí no se cargan ni se cambian entrevistas. Si el estado está mal, que el usuario lo corrija en KeyWords.`;
        return { ok: false, code: "INVALID_STATUS", message } as const;
    }
    const message =
        status === "REJECTED"
            ? `La postulación está en "${STATUS_LABELS.REJECTED}". Si al final te llamaron, pasala primero a "${STATUS_LABELS.INTERVIEW}".`
            : `Esta postulación no figura como enviada. Pasala primero a "${STATUS_LABELS.APPLIED}" y después cargá la entrevista.`;
    return { ok: false, code: "INVALID_STATUS", message } as const;
}

/**
 * Carga una entrevista. Si la postulación todavía no estaba en entrevista, la pasa ahí con su paso en el historial, en
 * la misma transacción. La misma entrevista con los mismos datos no suma otra, pero también la pasa si hace falta. Sin
 * ronda (null), es la que sigue a las cargadas.
 */
export async function saveInterview(
    profileId: string,
    applicationId: string,
    details: Omit<InterviewInput, "round"> & { round: number | null },
    actor: NoteActor = "USER"
): Promise<ActionResult<SavedInterview>> {
    return withProfileLock<ActionResult<SavedInterview>>(profileId, async (tx) => {
        const application = await tx.jobApplication.findFirst({
            where: { id: applicationId, profileId },
            select: { status: true, appliedAt: true, interviews: true },
        });
        if (!application) return noApplication;
        const { status, interviews } = application;
        const refusal = statusRefusal(status, actor);
        if (refusal) return refusal;

        const existing = interviews.find(({ startsAt }) => startsAt.getTime() === details.startsAt.getTime());
        const input: InterviewInput = { ...details, round: details.round ?? existing?.round ?? Math.min(nextRound(interviews), LIMITS.interviewRound) };
        if (existing && !isSameInterview(existing, input)) return sameTime;
        if (!existing && interviews.length >= LIMITS.interviewsPerApplication) {
            return { ok: false, code: "LIMIT_REACHED", message: `Llegaste a ${LIMITS.interviewsPerApplication} entrevistas en esta postulación. Borrá una para cargar otra.` };
        }
        if (!existing && !(await hasStorageFor(tx, profileId, interviewBytes(input)))) return storageFull;

        // El mismo instante en el paso y en la entrevista: así "Para seguir" sabe que es la de este llamado
        const now = new Date();
        const statusChanged = status !== "INTERVIEW";
        if (statusChanged) {
            // La escritura repite el estado leído: el cambio de estado de a una no toma el candado del perfil
            const { count } = await tx.jobApplication.updateMany({
                where: { id: applicationId, profileId, status },
                data: transitionPatch(application, "INTERVIEW"),
            });
            if (count !== 1) return changedMeanwhile;
            await recordStatusEvent(tx, applicationId, "INTERVIEW", actor, now);
        }
        const { id } = existing ?? (await tx.interview.create({ data: { ...input, applicationId, profileId, createdAt: now }, select: { id: true } }));
        // La volvió a cargar para este llamado
        if (existing && statusChanged) await tx.interview.updateMany({ where: { id, profileId }, data: { createdAt: now } });
        const { startsAt, timeZone, round } = input;
        return { ok: true, data: { status: "INTERVIEW", statusChanged, interview: { id, startsAt, timeZone, round } } };
    });
}

function isSameInterview(row: InterviewInput, input: InterviewInput): boolean {
    const fields = ["timeZone", "round", "durationMinutes", "platform", "meetingUrl", "notes"] as const;
    return fields.every((field) => row[field] === input[field]);
}

/** Cambia los datos de una entrevista. No toca el resultado ni el estado de la postulación. */
export async function updateInterview(profileId: string, id: string, input: InterviewInput): Promise<ActionResult> {
    return withProfileLock<ActionResult>(profileId, async (tx) => {
        const current = await tx.interview.findFirst({ where: { id, profileId } });
        return current ? writeInterview(tx, profileId, current, input) : noInterview;
    });
}

async function writeInterview(
    tx: Prisma.TransactionClient,
    profileId: string,
    current: InterviewInput & { id: string; applicationId: string },
    input: InterviewInput
): Promise<ActionResult> {
    const { id, applicationId } = current;
    const atThatTime = await tx.interview.findMany({ where: { applicationId, profileId, startsAt: input.startsAt }, select: { id: true } });
    if (atThatTime.some((other) => other.id !== id)) return sameTime;
    if (!(await hasStorageFor(tx, profileId, interviewBytes(input) - interviewBytes(current)))) return storageFull;
    await tx.interview.updateMany({ where: { id, profileId }, data: input });
    return { ok: true, data: undefined };
}

/**
 * Lo mismo desde un agente: cambia solo lo que viene en `changes`, porque el agente no tiene a la vista el resto. La
 * entrevista tiene que ser de esa postulación, que es la que el usuario confirmó, y en un estado en el que se cargan.
 */
export async function changeInterviewForAgent(
    profileId: string,
    applicationId: string,
    id: string,
    changes: Partial<InterviewInput>
): Promise<ActionResult<SavedInterview>> {
    return withProfileLock<ActionResult<SavedInterview>>(profileId, async (tx) => {
        const found = await tx.interview.findFirst({ where: { id, profileId, applicationId }, include: { application: { select: { status: true } } } });
        if (!found) return noInterview;
        const { application, ...current } = found;
        const refusal = statusRefusal(application.status, "AGENT");
        if (refusal) return refusal;

        const { startsAt, timeZone, round, durationMinutes, platform, meetingUrl, notes } = { ...current, ...changes };
        const written = await writeInterview(tx, profileId, current, { startsAt, timeZone, round, durationMinutes, platform, meetingUrl, notes });
        if (!written.ok) return written;
        return { ok: true, data: { status: application.status, statusChanged: false, interview: { id, startsAt, timeZone, round } } };
    });
}

/** Anota cómo salió. Un "no la pasé" no rechaza la postulación: eso lo decide el usuario aparte. */
export async function saveInterviewOutcome(profileId: string, id: string, outcome: InterviewOutcome | null): Promise<ActionResult> {
    return withProfileLock<ActionResult>(profileId, async (tx) => {
        const { count } = await tx.interview.updateMany({ where: { id, profileId }, data: { outcome } });
        return count === 1 ? { ok: true, data: undefined } : noInterview;
    });
}

/** Borra una entrevista. La postulación queda en el estado en que estaba. */
export async function deleteInterview(profileId: string, id: string): Promise<ActionResult> {
    // Con el candado: "Deshacer" una respuesta mira si hay entrevistas cargadas
    return withProfileLock<ActionResult>(profileId, async (tx) => {
        const { count } = await tx.interview.deleteMany({ where: { id, profileId } });
        return count === 1 ? { ok: true, data: undefined } : noInterview;
    });
}

export interface SavedContact {
    /** No se guardó: ese mail ya está en la misma empresa. Con el puesto de la postulación en la que figura, si hay una. */
    repeated: { id: string; name: string; applicationId: string | null; jobTitle: string | null } | null;
}

const saved: ActionResult<SavedContact> = { ok: true, data: { repeated: null } };

async function findRepeated(tx: Prisma.TransactionClient, profileId: string, input: ContactInput, editedId?: string): Promise<SavedContact["repeated"]> {
    if (!input.email) return null;
    // Se compara acá y no en la base: son 500 como mucho, y su filtro sin mayúsculas trata % y _ como comodines
    const contacts = await tx.contact.findMany({
        where: { profileId, email: { not: null } },
        select: { id: true, name: true, company: true, email: true, applicationId: true, application: { select: { jobTitle: true } } },
    });
    const found = findRepeatedContact(contacts, input, editedId);
    return found && { id: found.id, name: found.name, applicationId: found.applicationId, jobTitle: found.application?.jobTitle ?? null };
}

/** Guarda un contacto en una postulación. Con `allowRepeated` lo guarda aunque ese mail ya esté en la misma empresa. */
export async function saveContact(profileId: string, applicationId: string, input: ContactInput, allowRepeated: boolean): Promise<ActionResult<SavedContact>> {
    return withProfileLock<ActionResult<SavedContact>>(profileId, async (tx) => {
        if (!(await tx.jobApplication.findFirst({ where: { id: applicationId, profileId }, select: { id: true } }))) return noApplication;
        // El mismo en la misma postulación es el mismo clic
        const { name, company, email, role } = input;
        if (await tx.contact.findFirst({ where: { profileId, applicationId, name, company, email, role }, select: { id: true } })) return saved;
        const repeated = allowRepeated ? null : await findRepeated(tx, profileId, input);
        if (repeated) return { ok: true, data: { repeated } };
        if ((await tx.contact.count({ where: { profileId } })) >= LIMITS.contactsPerProfile) {
            return { ok: false, code: "LIMIT_REACHED", message: `Llegaste a ${LIMITS.contactsPerProfile} contactos. Borrá alguno para cargar otro.` };
        }
        if (!(await hasStorageFor(tx, profileId, contactBytes(input)))) return storageFull;
        await tx.contact.create({ data: { ...input, applicationId, profileId } });
        return saved;
    });
}

export async function updateContact(profileId: string, id: string, input: ContactInput, allowRepeated: boolean): Promise<ActionResult<SavedContact>> {
    return withProfileLock<ActionResult<SavedContact>>(profileId, async (tx) => {
        const current = await tx.contact.findFirst({ where: { id, profileId } });
        if (!current) return noContact;
        const repeated = allowRepeated ? null : await findRepeated(tx, profileId, input, id);
        if (repeated) return { ok: true, data: { repeated } };
        if (!(await hasStorageFor(tx, profileId, contactBytes(input) - contactBytes(current)))) return storageFull;
        await tx.contact.updateMany({ where: { id, profileId }, data: input });
        return saved;
    });
}

/** Pasa un contacto que ya está a otra postulación del perfil: deja de figurar en la que estaba. */
export async function reassignContact(profileId: string, id: string, applicationId: string): Promise<ActionResult> {
    return withProfileLock<ActionResult>(profileId, async (tx) => {
        if (!(await tx.jobApplication.findFirst({ where: { id: applicationId, profileId }, select: { id: true } }))) return noApplication;
        const { count } = await tx.contact.updateMany({ where: { id, profileId }, data: { applicationId } });
        return count === 1 ? { ok: true, data: undefined } : noContact;
    });
}

export async function deleteContact(profileId: string, id: string): Promise<ActionResult> {
    return withProfileLock<ActionResult>(profileId, async (tx) => {
        const { count } = await tx.contact.deleteMany({ where: { id, profileId } });
        return count === 1 ? { ok: true, data: undefined } : noContact;
    });
}
