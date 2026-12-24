import "server-only";

import type { Prisma } from "@prisma/client";
import { withProfileLock } from "@/lib/profileLock";
import { hasStorageFor, STORAGE_FULL_MESSAGE, textBytes } from "@/lib/storageQuota";
import type { ActionResult } from "@/lib/validation";
import { recordStatusEvent, type EventActor, type EventType } from "./events";
import { canCloseWithoutReply, isFollowUpStatus } from "./followUp";
import { STATUS_LABELS } from "./status";
import { transitionPatch } from "./transitions";

/** Un segundo aviso antes de esto es el mismo clic repetido, no otro mensaje. */
const REPEATED_CLICK_MS = 10 * 60 * 1000;

const ACTOR: EventActor = "USER";

/**
 * Anota que el usuario le escribió a la empresa. No cambia el estado ni envía nada. Si ya hay uno anotado hace menos
 * de 10 minutos no suma otro: se mira dentro del candado, así dos clics a la vez no pasan los dos. La nota de ese
 * segundo clic va al que ya estaba si no tenía ninguna; si tenía otra no se pisa, y vuelve NOTE_NOT_SAVED.
 */
export async function saveFollowUp(profileId: string, id: string, note: string | null): Promise<ActionResult> {
    return withProfileLock<ActionResult>(profileId, async (tx) => {
        const application = await tx.jobApplication.findFirst({ where: { id, profileId }, select: { status: true } });
        if (!application) return { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." };
        if (!isFollowUpStatus(application.status)) {
            return {
                ok: false,
                code: "INVALID_STATUS",
                message: `Solo se anotan mensajes en una postulación en "${STATUS_LABELS.APPLIED}" o "${STATUS_LABELS.INTERVIEW}".`,
            };
        }

        const type: EventType = "FOLLOW_UP";
        const recent = await tx.applicationEvent.findFirst({
            where: { applicationId: id, type, createdAt: { gt: new Date(Date.now() - REPEATED_CLICK_MS) } },
            orderBy: { createdAt: "desc" },
            select: { id: true, note: true },
        });
        if (recent && (!note || note === recent.note)) return { ok: true, data: undefined };
        if (recent?.note) {
            return { ok: false, code: "NOTE_NOT_SAVED", message: "Ya lo habías anotado hace un momento; la nota nueva no se guardó." };
        }

        if (note && !(await hasStorageFor(tx, profileId, textBytes(note)))) {
            return { ok: false, code: "STORAGE_FULL", message: STORAGE_FULL_MESSAGE };
        }
        if (recent) await tx.applicationEvent.update({ where: { id: recent.id }, data: { note } });
        else await tx.applicationEvent.create({ data: { applicationId: id, type, note, actor: ACTOR } });
        return { ok: true, data: undefined };
    });
}

/**
 * Pasa a "Sin respuesta", de las pedidas, las del perfil que cumplen `canCloseWithoutReply` en este momento: lo que
 * se movió desde que el usuario las vio no se toca. Devuelve cuántas cerró de verdad.
 */
export async function closeStaleApplications(profileId: string, ids: string[]): Promise<number> {
    return withProfileLock(profileId, async (tx) => {
        const found = await tx.jobApplication.findMany({
            where: { id: { in: ids }, profileId, status: "APPLIED" },
            select: { id: true, status: true, appliedAt: true, events: { select: { occurredAt: true } } },
        });
        const now = new Date();
        let closed = 0;
        for (const application of found) {
            if (canCloseWithoutReply(application, now) && (await close(tx, profileId, application))) closed++;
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
    await recordStatusEvent(tx, application.id, "NO_RESPONSE", ACTOR);
    return true;
}
