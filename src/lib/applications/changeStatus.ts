import "server-only";

import prisma from "@/lib/prisma";
import { parseApplicationStatus, type ActionResult, type ApplicationStatusValue } from "@/lib/validation";
import { skipApplications } from "./skip";
import { STATUS_LABELS, isApplicationStatus } from "./status";
import { canTransition, transitionPatch } from "./transitions";

const changedMeanwhile = {
    ok: false,
    code: "CONFLICT",
    message: "La postulación cambió mientras tanto. Recargá la página y probá de nuevo.",
} as const;

function refusal(from: string, to: ApplicationStatusValue): string {
    const fromLabel = isApplicationStatus(from) ? STATUS_LABELS[from] : from;
    const base = `Una postulación en "${fromLabel}" no puede pasar a "${STATUS_LABELS[to]}".`;
    // El caso que más se va a ver: querer devolver a la cola algo que ya se envió
    return to === "READY" || to === "APPROVED"
        ? `${base} Lo que ya se envió no vuelve a la cola: si la marcaste por error, borrala y cargala de nuevo.`
        : base;
}

/**
 * Cambia el estado de una postulación del perfil por pedido del usuario en la web. Solo acepta las
 * transiciones de la tabla (transitions.ts) y escribe junto con el estado lo que la transición implica:
 * fecha de envío, motivo del descarte y quién aprobó.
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
        select: { id: true, status: true, appliedAt: true },
    });
    if (!current) return { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." };
    if (current.status === to) return { ok: true, data: { id, status: to } };
    if (!canTransition("USER", current.status, to)) {
        return { ok: false, code: "INVALID_TRANSITION", message: refusal(current.status, to) };
    }

    // Un descarte deja su línea en las notas igual que el de la cola; sin motivo no aprende nada
    if (to === "SKIPPED") {
        const { skipped } = await skipApplications(profileId, [{ id }], [current.status]);
        return skipped.length === 1 ? { ok: true, data: { id, status: to } } : changedMeanwhile;
    }

    // Solo se escribe si sigue en el estado que se leyó: el agente o la búsqueda pudieron cambiarlo recién
    const { count } = await prisma.jobApplication.updateMany({
        where: { id, profileId, status: current.status },
        data: transitionPatch(current, to, { approvedBy: "USER" }),
    });
    return count === 1 ? { ok: true, data: { id, status: to } } : changedMeanwhile;
}
