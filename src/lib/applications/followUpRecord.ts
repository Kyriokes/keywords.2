import "server-only";

import type { Prisma } from "@prisma/client";
import { withProfileLock } from "@/lib/profileLock";
import { hasStorageFor, STORAGE_FULL_MESSAGE, textBytes } from "@/lib/storageQuota";
import type { ActionResult } from "@/lib/validation";
import { recordStatusEvent, type EventActor, type EventType, type NoteActor } from "./events";
import { canCloseWithoutReply, followUpState, isBeforeInterview, isFollowUpStatus, sentDate } from "./followUp";
import { STATUS_LABELS } from "./status";
import { transitionPatch } from "./transitions";

/** Un segundo aviso antes de esto es el mismo clic repetido, no otro mensaje. */
export const REPEATED_CLICK_MS = 10 * 60 * 1000;

/** Cuántas se cierran por transacción: son dos escrituras por cada una, y todas juntas no entran en su límite de tiempo. */
const CLOSE_BATCH_SIZE = 25;

/** Cerrar de a varias se hace solo en la web. */
const CLOSED_BY: EventActor = "USER";

/**
 * Anota que el usuario le escribió a la empresa. No cambia el estado ni envía nada. Si ya hay uno anotado hace menos
 * de 10 minutos, y después no hubo una respuesta ni un cambio de estado, no suma otro: se mira dentro del candado, así
 * dos clics a la vez no pasan los dos. La nota de ese segundo clic va al que ya estaba si no tenía ninguna; si tenía
 * otra no se pisa, y vuelve NOTE_NOT_SAVED. Con una entrevista por delante no se anota nada, y la web no lo ofrece.
 */
export async function saveFollowUp(profileId: string, id: string, note: string | null, actor: NoteActor = "USER"): Promise<ActionResult> {
    return withProfileLock<ActionResult>(profileId, async (tx) => {
        const application = await tx.jobApplication.findFirst({
            where: { id, profileId },
            select: {
                status: true,
                date: true,
                appliedAt: true,
                events: { select: { id: true, type: true, status: true, note: true, occurredAt: true, createdAt: true, approximate: true } },
                interviews: { select: { startsAt: true, createdAt: true } },
            },
        });
        if (!application) return { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." };
        if (!isFollowUpStatus(application.status)) {
            return {
                ok: false,
                code: "INVALID_STATUS",
                message: `Solo se anotan mensajes en una postulación en "${STATUS_LABELS.APPLIED}" o "${STATUS_LABELS.INTERVIEW}".`,
            };
        }

        const type: EventType = "FOLLOW_UP";
        const now = new Date();
        const recent = repeatedClick(application.events, now);
        if (recent && (!note || note === recent.note)) return { ok: true, data: undefined };
        if (recent?.note) {
            return { ok: false, code: "NOTE_NOT_SAVED", message: "Ya lo habías anotado hace un momento; la nota nueva no se guardó." };
        }

        const state = followUpState({ ...application, appliedAt: sentDate(application) }, now);
        if (!recent && state && isBeforeInterview(state, now)) {
            return { ok: false, code: "NOT_DUE", message: "Todavía no fue la entrevista: los mensajes de antes de la entrevista no se anotan como seguimiento." };
        }

        if (note && !(await hasStorageFor(tx, profileId, textBytes(note)))) {
            return { ok: false, code: "STORAGE_FULL", message: STORAGE_FULL_MESSAGE };
        }
        if (recent) await tx.applicationEvent.update({ where: { id: recent.id }, data: { note } });
        else await tx.applicationEvent.create({ data: { applicationId: id, type, note, actor } });
        return { ok: true, data: undefined };
    });
}

/** El seguimiento que se está repitiendo, o null si este es otro: después del último pasó algo, o ya pasó un rato. */
function repeatedClick<T extends { type: string; createdAt: Date }>(events: T[], now: Date): T | null {
    // Lo que hizo la empresa llega como REPLY o como STATUS: el último de los tres dice si lo de ahora le contesta
    const last = events.reduce<T | null>((latest, event) => (latest && latest.createdAt > event.createdAt ? latest : event), null);
    return last?.type === "FOLLOW_UP" && now.getTime() - last.createdAt.getTime() < REPEATED_CLICK_MS ? last : null;
}

export interface CloseResult {
    /** Cuántas se cerraron de verdad. */
    closed: number;
    /** Está solo si una tanda falló: las anteriores quedaron cerradas y el resto no se llegó a cerrar. */
    interrupted?: true;
}

/**
 * Pasa a "Sin respuesta", de las pedidas, las del perfil que cumplen `canCloseWithoutReply` en este momento: lo que
 * se movió desde que el usuario las vio no se toca. Va de a tandas, cada una con su candado y su transacción. Si una
 * falla no sigue con las demás; si todavía no se había cerrado ninguna, el error sale tal cual.
 */
export async function closeStaleApplications(profileId: string, ids: string[]): Promise<CloseResult> {
    let closed = 0;
    for (let start = 0; start < ids.length; start += CLOSE_BATCH_SIZE) {
        try {
            closed += await closeBatch(profileId, ids.slice(start, start + CLOSE_BATCH_SIZE));
        } catch (error) {
            if (closed === 0) throw error;
            console.error("Se cortó el cierre de varias postulaciones:", error);
            return { closed, interrupted: true };
        }
    }
    return { closed };
}

async function closeBatch(profileId: string, ids: string[]): Promise<number> {
    return withProfileLock(profileId, async (tx) => {
        const found = await tx.jobApplication.findMany({
            where: { id: { in: ids }, profileId, status: "APPLIED" },
            select: { id: true, status: true, date: true, appliedAt: true, events: { select: { occurredAt: true } } },
        });
        const now = new Date();
        let closed = 0;
        for (const application of found) {
            if (canCloseWithoutReply({ ...application, appliedAt: sentDate(application) }, now) && (await close(tx, profileId, application))) closed++;
        }
        return closed;
    });
}

async function close(
    tx: Prisma.TransactionClient,
    profileId: string,
    application: { id: string; status: string; appliedAt: Date | null }
): Promise<boolean> {
    // La escritura repite el estado leído: el cambio de estado de a una no toma el candado del perfil
    const { count } = await tx.jobApplication.updateMany({
        where: { id: application.id, profileId, status: application.status },
        data: transitionPatch(application, "NO_RESPONSE"),
    });
    if (count !== 1) return false;
    await recordStatusEvent(tx, application.id, "NO_RESPONSE", CLOSED_BY);
    return true;
}
