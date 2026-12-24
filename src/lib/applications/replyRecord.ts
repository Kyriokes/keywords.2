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

export interface SavedReply {
    /** Cómo quedó la postulación. */
    status: string;
    /** false si había otro resumen anotado hace un momento: ese no se pisa. */
    noteSaved: boolean;
}

/**
 * Anota lo que contestó la empresa y, si corresponde (`replyTarget`), cambia el estado: todo en la misma transacción.
 * Si ya hay una respuesta anotada hace menos de 10 minutos no suma otra, como con los seguimientos: es el mismo clic, o
 * el usuario que corrige el tipo. El estado sí cambia, y el resumen va a la que ya estaba si no tenía ninguno.
 * No mira la sesión: quien la llama ya sabe de quién es el perfil.
 */
export async function saveReply(profileId: string, id: string, reply: RecordedReply, note: string | null): Promise<ActionResult<SavedReply>> {
    return withProfileLock<ActionResult<SavedReply>>(profileId, async (tx) => {
        const application = await tx.jobApplication.findFirst({
            where: { id, profileId },
            select: { status: true, appliedAt: true, events: { orderBy: EVENT_ORDER, select: { type: true, status: true } } },
        });
        if (!application) return { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." };

        const now = new Date();
        const recent = await tx.applicationEvent.findFirst({
            where: { applicationId: id, type: TYPE, createdAt: { gt: new Date(now.getTime() - REPEATED_CLICK_MS) } },
            orderBy: { createdAt: "desc" },
            select: { id: true, note: true },
        });
        const { status } = application;
        const to = replyTarget(reply, application);
        // El segundo clic de un rechazo encuentra la postulación ya rechazada: no es un error
        const isRepeatedRejection = recent !== null && reply === "REJECTION" && status === "REJECTED";
        if (!isRepeatedRejection && (!isAwaitingReply(status) || (to && !canUserTransition(application, to)))) {
            const label = isApplicationStatus(status) ? STATUS_LABELS[status] : status;
            return { ok: false, code: "INVALID_STATUS", message: `La postulación está en "${label}": ahí no se anotan respuestas.` };
        }

        const writesNote = note !== null && !recent?.note;
        if (writesNote && !(await hasStorageFor(tx, profileId, textBytes(note)))) {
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
            await recordStatusEvent(tx, id, to, ACTOR, isReopening ? new Date(now.getTime() - 1) : now);
        }
        if (!recent) await tx.applicationEvent.create({ data: { applicationId: id, type: TYPE, note, actor: ACTOR, occurredAt: now } });
        else if (writesNote) await tx.applicationEvent.update({ where: { id: recent.id }, data: { note } });

        return { ok: true, data: { status: to ?? status, noteSaved: note === null || writesNote || recent?.note === note } };
    });
}
