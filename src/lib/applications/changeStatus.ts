import "server-only";

import prisma from "@/lib/prisma";
import { parseApplicationStatus, type ActionResult, type ApplicationStatusValue } from "@/lib/validation";
import { isManualOffer } from "./applyMode";
import { recordStatusEvent } from "./events";
import { skipApplications } from "./skip";
import { STATUS_LABELS, isApplicationStatus } from "./status";
import { canUserTransition, isSentStatus, transitionPatch, wasSent } from "./transitions";

/** La postulación ya no estaba como se la leyó: no se escribió nada. */
export const changedMeanwhile = {
    ok: false,
    code: "CONFLICT",
    message: "La postulación cambió mientras tanto. Recargá la página y probá de nuevo.",
} as const;

function refusal(current: { status: string; appliedAt: Date | null }, to: ApplicationStatusValue): string {
    const from = current.status;
    const fromLabel = isApplicationStatus(from) ? STATUS_LABELS[from] : from;
    const base = `Una postulación en "${fromLabel}" no puede pasar a "${STATUS_LABELS[to]}".`;
    // El caso que más se va a ver: querer devolver a la cola algo que ya se envió
    if ((to === "READY" || to === "APPROVED") && wasSent(current)) {
        if (!isSentStatus(from)) {
            return `Esta postulación ya figura como enviada: no vuelve a "${STATUS_LABELS[to]}", para que no te postules dos veces.`;
        }
        return `${base} Lo que ya se envió no vuelve a la cola, para que no te postules dos veces. Si la marcaste "${STATUS_LABELS.APPLIED}" por error, pasala a "${STATUS_LABELS.SAVED}": conserva la carta, las respuestas y las notas.`;
    }
    // Una descartada se aprueba en dos pasos: primero vuelve a la cola
    if (from === "SKIPPED" && to === "APPROVED") {
        return `${base} Devolvela primero a la cola ("${STATUS_LABELS.READY}") y después aprobala.`;
    }
    return base;
}

/**
 * Cambia el estado de una postulación del perfil por pedido del usuario en la web. Solo acepta las
 * transiciones de la tabla (transitions.ts) y escribe junto con el estado lo que la transición implica:
 * fecha de envío, motivo del descarte, quién aprobó y el paso en el historial.
 */
export async function changeApplicationStatus(
    profileId: string,
    id: unknown,
    status: unknown
): Promise<ActionResult<{ id: string; status: ApplicationStatusValue }>> {
    const to = parseApplicationStatus(status);
    if (typeof id !== "string" || !id || !to) {
        return { ok: false, code: "INVALID_INPUT", message: "El estado pedido no es válido." };
    }

    const current = await prisma.jobApplication.findFirst({
        where: { id, profileId },
        select: { id: true, status: true, appliedAt: true, applyMode: true, link: true, applyUrl: true },
    });
    if (!current) return { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." };
    if (current.status === to) return { ok: true, data: { id, status: to } };
    if (!canUserTransition(current, to)) {
        return { ok: false, code: "INVALID_TRANSITION", message: refusal(current, to) };
    }

    // Un descarte deja su línea en las notas igual que el de la cola; sin motivo no aprende nada
    if (to === "SKIPPED") {
        const { skipped } = await skipApplications(profileId, [{ id }], [current.status]);
        return skipped.length === 1 ? { ok: true, data: { id, status: to } } : changedMeanwhile;
    }

    // Una guardada (o una vieja) que entra a la cola sin modo lo recibe según su dominio, igual que al crearse:
    // sin él el agente no la ve en su tanda y la cola la trata como manual sin que nadie lo haya decidido
    const applyMode =
        (to === "READY" || to === "APPROVED") && current.applyMode === null
            ? { applyMode: isManualOffer(current.link, current.applyUrl) ? "UNSUPPORTED" : "EXTERNAL_FORM" }
            : {};

    // Solo se escribe si sigue en el estado que se leyó: el agente o la búsqueda pudieron cambiarlo recién
    // Con el historial en la misma transacción: si no se puede anotar, el estado tampoco cambia
    const count = await prisma.$transaction(async (tx) => {
        const updated = await tx.jobApplication.updateMany({
            where: { id, profileId, status: current.status },
            data: { ...transitionPatch(current, to, { approvedBy: "USER" }), ...applyMode },
        });
        if (updated.count === 1) await recordStatusEvent(tx, id, to, "USER");
        return updated.count;
    });
    return count === 1 ? { ok: true, data: { id, status: to } } : changedMeanwhile;
}
