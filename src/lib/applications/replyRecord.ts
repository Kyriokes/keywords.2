import "server-only";

import { withProfileLock } from "@/lib/profileLock";
import { hasStorageFor, STORAGE_FULL_MESSAGE, textBytes } from "@/lib/storageQuota";
import type { ActionResult } from "@/lib/validation";
import { changedMeanwhile } from "./changeStatus";
import { EVENT_ORDER, recordStatusEvent, type EventType, type NoteActor } from "./events";
import { REPEATED_CLICK_MS } from "./followUpRecord";
import { isAwaitingReply, replyTarget, type RecordedReply } from "./replyOutcome";
import { STATUS_LABELS, isApplicationStatus } from "./status";
import { canTransition, canUserTransition, transitionPatch } from "./transitions";

const TYPE: EventType = "REPLY";

/** Hasta cuándo se puede deshacer una respuesta recién anotada. */
const UNDO_MS = 10 * 60 * 1000;
/** Al reabrir una postulación, el paso va este instante antes que la respuesta. */
const REOPENING_GAP_MS = 1;

export interface SavedReply {
    /** Cómo quedó la postulación. */
    status: string;
    /** La respuesta anotada, para poder deshacerla. */
    replyId: string;
    /** No se guardó otra: hace un momento ya había una igual, que pudo ser de otro tipo. */
    alreadySaved: boolean;
    /** Si es lo último que pasó: si no, `undoSavedReply` la va a rechazar. */
    canUndo: boolean;
}

interface LoadedInterview {
    createdAt: Date;
}

/** Si el usuario cargó una entrevista después de esa respuesta: las que ya estaban no cambian nada. */
const hasLaterInterview = (interviews: LoadedInterview[], reply: SavedEvent) => interviews.some(({ createdAt }) => createdAt >= reply.createdAt);

const EVENT_FIELDS = { id: true, type: true, status: true, note: true, occurredAt: true, createdAt: true } as const;
interface SavedEvent {
    id: string;
    type: string;
    status: string | null;
    note: string | null;
    occurredAt: Date;
    createdAt: Date;
}

/** El paso que trajo una respuesta: lleva su misma hora, o el instante anterior si reabrió la postulación. */
function stepOf(events: SavedEvent[], reply: SavedEvent): { event: SavedEvent; isReopening: boolean } | null {
    const gapTo = (event: SavedEvent) => reply.occurredAt.getTime() - event.occurredAt.getTime();
    const event = events.find((other) => other.type === "STATUS" && gapTo(other) >= 0 && gapTo(other) <= REOPENING_GAP_MS);
    return event ? { event, isReopening: gapTo(event) > 0 } : null;
}

/** Lo que hay que borrar para deshacer una respuesta, o null si después pasó algo más. */
function undoneBy({ status, events }: { status: string; events: SavedEvent[] }, reply: SavedEvent): string[] | null {
    const step = stepOf(events, reply)?.event;
    // Pasarla a guardada no deja paso en el historial: también hay que mirar el estado
    if (step ? status !== step.status : !isAwaitingReply(status)) return null;
    const ids = step ? [reply.id, step.id] : [reply.id];
    return events.slice(-ids.length).every((event) => ids.includes(event.id)) ? ids : null;
}

/** De qué tipo pudo ser una respuesta anotada. El tipo no se guarda: lo dice, a veces, el paso que trajo. */
function possibleTypes(events: SavedEvent[], reply: SavedEvent): RecordedReply[] {
    const step = stepOf(events, reply);
    if (!step) return ["INTERVIEW", "OFFER", "ACTION", "OTHER"];
    if (step.isReopening) return ["OFFER", "ACTION", "OTHER"];
    return step.event.status === "REJECTED" ? ["REJECTION"] : ["INTERVIEW"];
}

/**
 * Anota lo que contestó la empresa y, si corresponde (`replyTarget`), cambia el estado: todo en la misma transacción.
 * Repetir la misma respuesta con el mismo resumen antes de los 10 minutos es el mismo clic, y no suma otra; si no se
 * puede saber si era del mismo tipo, tampoco, pero lo dice (`alreadySaved`). Para corregir una equivocada está
 * `undoSavedReply`. No mira la sesión: quien la llama ya sabe de quién es el perfil. Un agente tiene su propia tabla de
 * cambios (AGENT_REPLY_TRANSITIONS), y lo que anota queda a su nombre.
 */
export async function saveReply(
    profileId: string,
    id: string,
    reply: RecordedReply,
    note: string | null,
    actor: NoteActor = "USER"
): Promise<ActionResult<SavedReply>> {
    return withProfileLock<ActionResult<SavedReply>>(profileId, async (tx) => {
        const application = await tx.jobApplication.findFirst({
            where: { id, profileId },
            select: {
                status: true,
                appliedAt: true,
                events: { orderBy: EVENT_ORDER, select: EVENT_FIELDS },
                interviews: { select: { createdAt: true } },
            },
        });
        if (!application) return { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." };

        const now = new Date();
        const { status, events, interviews, appliedAt } = application;
        const to = replyTarget(reply, application);
        if (!to) {
            const isRecent = ({ createdAt }: SavedEvent) => now.getTime() - createdAt.getTime() < REPEATED_CLICK_MS;
            const repeated = events
                .filter((event) => event.type === TYPE && event.note === note && isRecent(event))
                .map((event) => ({ event, types: possibleTypes(events, event) }))
                .filter(({ types }) => types.includes(reply))
                // La última, pero antes una que seguro sea de este tipo
                .reduce<{ event: SavedEvent; types: RecordedReply[] } | null>((best, other) => (best && best.types.length < other.types.length ? best : other), null);
            if (repeated) {
                const { event, types } = repeated;
                const canUndo = undoneBy(application, event) !== null && !hasLaterInterview(interviews, event);
                return { ok: true, data: { status, replyId: event.id, alreadySaved: types.length > 1, canUndo } };
            }
        }
        const label = isApplicationStatus(status) ? STATUS_LABELS[status] : status;
        if (!isAwaitingReply(status) || (to && !canUserTransition(application, to))) {
            return { ok: false, code: "INVALID_STATUS", message: `La postulación está en "${label}": ahí no se anotan respuestas.` };
        }
        if (to && actor === "AGENT" && !canTransition("AGENT_REPLY", status, to)) {
            return {
                ok: false,
                code: "INVALID_TRANSITION",
                message: `La postulación está en "${label}" y con esa respuesta vuelve a "${STATUS_LABELS[to]}": eso lo hace el usuario en KeyWords, en "Para seguir", con "Pegar una respuesta".`,
            };
        }
        if (note && !(await hasStorageFor(tx, profileId, textBytes(note)))) {
            return { ok: false, code: "STORAGE_FULL", message: STORAGE_FULL_MESSAGE };
        }

        if (to) {
            // La escritura repite el estado leído: el cambio de estado de a una no toma el candado del perfil
            const { count } = await tx.jobApplication.updateMany({
                where: { id, profileId, status },
                data: transitionPatch(application, to, { now }),
            });
            if (count !== 1) return changedMeanwhile;
            // Hay postulaciones de antes del historial, o con un cambio que no quedó anotado. Se completa con el estado
            // que tenían: si no, el paso nuevo parecería venir de otro lado y "Deshacer" no sabría a dónde volver
            const lastStep = events.findLast((event) => event.type === "STATUS");
            if (lastStep?.status !== status && isApplicationStatus(status)) {
                const latest = now.getTime() - 2 * REOPENING_GAP_MS;
                const since = Math.min((lastStep?.occurredAt ?? appliedAt)?.getTime() ?? latest, latest);
                await recordStatusEvent(tx, id, status, "SYSTEM", new Date(since), { approximate: true });
            }
            // Al reabrirla, el estado va un instante antes que la respuesta: así el seguimiento parte de la respuesta y
            // no propone agradecer una entrevista vieja. Con una entrevista nueva van a la vez, y ahí vale la entrevista
            const isReopening = reply !== "INTERVIEW" && to !== "REJECTED";
            await recordStatusEvent(tx, id, to, actor, isReopening ? new Date(now.getTime() - REOPENING_GAP_MS) : now);
        }
        const { id: replyId } = await tx.applicationEvent.create({
            data: { applicationId: id, type: TYPE, note, actor, occurredAt: now },
            select: { id: true },
        });
        return { ok: true, data: { status: to ?? status, replyId, alreadySaved: false, canUndo: true } };
    });
}

/**
 * Borra una respuesta recién anotada, con el cambio de estado que trajo, y deja la postulación como estaba. Solo antes
 * de los 10 minutos y si después no pasó nada más, tampoco cargar una entrevista. `replyId` es la que devolvió
 * `saveReply`: así un segundo clic no se lleva la respuesta anterior.
 */
export async function undoSavedReply(profileId: string, id: string, replyId: string): Promise<ActionResult> {
    return withProfileLock<ActionResult>(profileId, async (tx) => {
        const application = await tx.jobApplication.findFirst({
            where: { id, profileId },
            select: { status: true, events: { orderBy: EVENT_ORDER, select: EVENT_FIELDS }, interviews: { select: { createdAt: true } } },
        });
        if (!application) return { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." };

        const { status, events, interviews } = application;
        const saved = events.find((event) => event.id === replyId && event.type === TYPE);
        const changed: ActionResult = {
            ok: false,
            code: "CONFLICT",
            message: "La postulación cambió después de esa respuesta: ya no se puede deshacer.",
        };
        if (!saved) return changed;
        if (Date.now() - saved.createdAt.getTime() >= UNDO_MS) {
            return { ok: false, code: "TOO_LATE", message: "Pasaron más de 10 minutos: ya no se puede deshacer. Podés cambiar el estado a mano." };
        }

        const step = stepOf(events, saved)?.event;
        const undone = undoneBy(application, saved);
        if (!undone) return changed;
        // No se borra sola ni queda en una postulación que ya no está en entrevista: la carga el usuario y la borra él
        if (hasLaterInterview(interviews, saved)) {
            return {
                ok: false,
                code: "INTERVIEW_LOADED",
                message: "Cargaste una entrevista después de esa respuesta. Si querés deshacerla, primero borrala en \"Enviadas\".",
            };
        }

        // `saveReply` deja anotado el estado anterior antes de cambiarlo
        const previous = step ? events.slice(0, -undone.length).findLast((event) => event.type === "STATUS")?.status : status;
        if (!previous) return changed;
        const { count } = await tx.jobApplication.updateMany({ where: { id, profileId, status }, data: { status: previous } });
        if (count !== 1) return changed;
        await tx.applicationEvent.deleteMany({ where: { applicationId: id, id: { in: undone } } });
        return { ok: true, data: undefined };
    });
}
