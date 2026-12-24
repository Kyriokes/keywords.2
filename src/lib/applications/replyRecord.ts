import "server-only";

import { withProfileLock } from "@/lib/profileLock";
import { hasStorageFor, STORAGE_FULL_MESSAGE, textBytes } from "@/lib/storageQuota";
import type { ActionResult } from "@/lib/validation";
import { changedMeanwhile } from "./changeStatus";
import { EVENT_ORDER, recordStatusEvent, type EventActor, type EventType } from "./events";
import { REPEATED_CLICK_MS } from "./followUpRecord";
import { isAwaitingReply, replyTarget, type RecordedReply } from "./replyOutcome";
import { STATUS_LABELS, isApplicationStatus } from "./status";
import { canUserTransition, transitionPatch } from "./transitions";

const TYPE: EventType = "REPLY";
const ACTOR: EventActor = "USER";

/** Hasta cuándo se puede deshacer una respuesta recién anotada. */
const UNDO_MS = 10 * 60 * 1000;
/** Al reabrir una postulación, el paso va este instante antes que la respuesta. */
const REOPENING_GAP_MS = 1;

export interface SavedReply {
    /** Cómo quedó la postulación. */
    status: string;
    /** La respuesta anotada, para poder deshacerla. */
    replyId: string;
}

/**
 * Anota lo que contestó la empresa y, si corresponde (`replyTarget`), cambia el estado: todo en la misma transacción.
 * Repetir la misma respuesta con el mismo resumen antes de los 10 minutos es el mismo clic, y no suma otra. Para
 * corregir una equivocada está `undoSavedReply`. No mira la sesión: quien la llama ya sabe de quién es el perfil.
 */
export async function saveReply(profileId: string, id: string, reply: RecordedReply, note: string | null): Promise<ActionResult<SavedReply>> {
    return withProfileLock<ActionResult<SavedReply>>(profileId, async (tx) => {
        const application = await tx.jobApplication.findFirst({
            where: { id, profileId },
            select: { status: true, appliedAt: true, events: { orderBy: EVENT_ORDER, select: { type: true, status: true } } },
        });
        if (!application) return { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." };

        const now = new Date();
        const { status } = application;
        const to = replyTarget(reply, application);
        if (!to) {
            const repeated = await tx.applicationEvent.findFirst({
                where: { applicationId: id, type: TYPE, note, createdAt: { gt: new Date(now.getTime() - REPEATED_CLICK_MS) } },
                orderBy: { createdAt: "desc" },
                select: { id: true },
            });
            if (repeated) return { ok: true, data: { status, replyId: repeated.id } };
        }
        if (!isAwaitingReply(status) || (to && !canUserTransition(application, to))) {
            const label = isApplicationStatus(status) ? STATUS_LABELS[status] : status;
            return { ok: false, code: "INVALID_STATUS", message: `La postulación está en "${label}": ahí no se anotan respuestas.` };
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
            // Al reabrirla, el estado va un instante antes que la respuesta: así el seguimiento parte de la respuesta y
            // no propone agradecer una entrevista vieja. Con una entrevista nueva van a la vez, y ahí vale la entrevista
            const isReopening = reply !== "INTERVIEW" && to !== "REJECTED";
            await recordStatusEvent(tx, id, to, ACTOR, isReopening ? new Date(now.getTime() - REOPENING_GAP_MS) : now);
        }
        const { id: replyId } = await tx.applicationEvent.create({
            data: { applicationId: id, type: TYPE, note, actor: ACTOR, occurredAt: now },
            select: { id: true },
        });
        return { ok: true, data: { status: to ?? status, replyId } };
    });
}

/**
 * Borra una respuesta recién anotada, con el cambio de estado que trajo, y deja la postulación como estaba. Solo antes
 * de los 10 minutos y si después no pasó nada más. `replyId` es la que devolvió `saveReply`: así un segundo clic no se
 * lleva la respuesta anterior.
 */
export async function undoSavedReply(profileId: string, id: string, replyId: string): Promise<ActionResult> {
    return withProfileLock<ActionResult>(profileId, async (tx) => {
        const application = await tx.jobApplication.findFirst({
            where: { id, profileId },
            select: {
                status: true,
                events: { orderBy: EVENT_ORDER, select: { id: true, type: true, status: true, occurredAt: true, createdAt: true } },
            },
        });
        if (!application) return { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." };

        const { status, events } = application;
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

        // El paso que trajo la respuesta lleva su misma hora, o el instante anterior si la reabrió
        const step = events.find((event) => {
            const gap = saved.occurredAt.getTime() - event.occurredAt.getTime();
            return event.type === "STATUS" && gap >= 0 && gap <= REOPENING_GAP_MS;
        });
        const undone = step ? [saved.id, step.id] : [saved.id];
        const before = events.slice(0, -undone.length);
        const isLast = before.every((event) => !undone.includes(event.id));
        // Pasarla a guardada no deja paso en el historial: también hay que mirar el estado
        if (!isLast || (step ? status !== step.status : !isAwaitingReply(status))) return changed;

        // Toda enviada tiene su historial; una cargada a mano sin fecha de envío puede no tenerlo, y es una enviada
        const previous = step ? (before.findLast((event) => event.type === "STATUS")?.status ?? "APPLIED") : status;
        const { count } = await tx.jobApplication.updateMany({ where: { id, profileId, status }, data: { status: previous } });
        if (count !== 1) return changed;
        await tx.applicationEvent.deleteMany({ where: { applicationId: id, id: { in: undone } } });
        return { ok: true, data: undefined };
    });
}
