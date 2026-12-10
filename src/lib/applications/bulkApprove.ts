import "server-only";

import prisma from "@/lib/prisma";
import { transitionPatch } from "./transitions";

/**
 * Aprueba, a nombre del usuario, las ofertas indicadas (las que vio en la cola) que siguen por aprobar (READY),
 * son del perfil y llegan al match pedido. Devuelve cuántas aprobó de verdad: es una sola escritura con todos
 * los filtros, así que lo que cambió de estado mientras tanto no se toca ni se cuenta.
 */
export async function approveReadyByScore(profileId: string, minScore: number, ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const { count } = await prisma.jobApplication.updateMany({
        where: { id: { in: ids }, profileId, status: "READY", score: { gte: minScore } },
        data: transitionPatch({ status: "READY", appliedAt: null }, "APPROVED", { approvedBy: "USER" }),
    });
    return count;
}
