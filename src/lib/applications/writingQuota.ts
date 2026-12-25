import "server-only";

import prisma from "@/lib/prisma";
import { isRateLimitedShared } from "@/lib/rateLimit";
import { LIMITS, type ActionResult } from "@/lib/validation";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
// Intentos por perfil y por hora, salgan bien o mal: el tope diario devuelve el lugar cuando la IA no responde,
// este no
const ATTEMPTS_PER_HOUR = 30;
// Y por minuto: cada texto son hasta dos pedidos a proveedores que comparten todos los usuarios y que limitan
// los pedidos por minuto; la ráfaga de un perfil no tiene que alcanzar para agotarlos
const ATTEMPTS_PER_MINUTE = 6;
/**
 * Resultados que no ocupan lugar en el tope diario: ningún proveedor llegó a responder, o la cuenta se llenó
 * mientras la IA escribía. Si respondió y el texto no sirvió (AI_INVALID) el pedido cuenta igual: la oferta la
 * puede armar un tercero para que falle siempre.
 */
const NOT_COUNTED_CODES = ["AI_SERVICE_UNAVAILABLE", "NO_CV", "STORAGE_FULL"];

/** Lo que se le dice al usuario en cada límite. */
export interface QuotaMessages {
    perHour: string;
    perMinute: string;
    perDay: string;
}

/**
 * Corre `write`, que le pide un texto a la IA, dentro de los límites de las cartas. La carta de una postulación y
 * el mensaje de seguimiento suman en los mismos contadores: por minuto, por hora y por día (`coverLettersPerDay`).
 */
export async function withWritingQuota<T>(
    { profileId, userId }: { profileId: string; userId: string },
    messages: QuotaMessages,
    write: () => Promise<ActionResult<T>>
): Promise<ActionResult<T>> {
    if (await isRateLimitedShared(`cover-letter:${profileId}`, ATTEMPTS_PER_HOUR, HOUR_MS)) {
        return { ok: false, code: "RATE_LIMITED", message: messages.perHour };
    }
    if (await isRateLimitedShared(`cover-letter-burst:${profileId}`, ATTEMPTS_PER_MINUTE, 60_000)) {
        return { ok: false, code: "RATE_LIMITED", message: messages.perMinute };
    }

    // Cada pedido a la IA se anota antes de hacerlo y después se cuenta: volver a pedir el mismo texto también
    // suma, y dos pedidos simultáneos no pueden pasar los dos con el último lugar libre
    const usage = await prisma.usageLog.create({ data: { userId, action: "GENERATE_COVER_LETTER" }, select: { id: true } });
    const releaseUsage = () => prisma.usageLog.delete({ where: { id: usage.id } }).catch((error) => console.error("Writing usage not released:", error));
    const recent = await prisma.usageLog.count({
        where: { userId, action: "GENERATE_COVER_LETTER", createdAt: { gte: new Date(Date.now() - DAY_MS) } },
    });
    if (recent > LIMITS.coverLettersPerDay) {
        await releaseUsage();
        return { ok: false, code: "LIMIT_REACHED", message: messages.perDay };
    }

    const result = await write();
    if (!result.ok && NOT_COUNTED_CODES.includes(result.code)) await releaseUsage();
    return result;
}
