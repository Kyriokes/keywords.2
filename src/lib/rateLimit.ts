import "server-only";
import prisma from "@/lib/prisma";

interface Window {
    stamps: number[];
    windowMs: number;
}

const hits = new Map<string, Window>();

// Cada tanto se borran las claves sin pedidos recientes: sin esto el mapa crece con cada usuario y token
const SWEEP_INTERVAL_MS = 60_000;
let lastSweep = 0;

function sweep(now: number) {
    lastSweep = now;
    for (const [key, { stamps, windowMs }] of hits) {
        if (stamps.every((timestamp) => now - timestamp >= windowMs)) hits.delete(key);
    }
}

/**
 * Límite simple por clave con ventana deslizante. Vive en la memoria del proceso:
 * con varias instancias cada una cuenta por separado, así que es un freno básico, no una garantía.
 * `cost` es cuántos lugares ocupa el pedido (por ejemplo, un lote de varios mensajes).
 */
export function isRateLimited(key: string, max: number, windowMs: number, cost = 1): boolean {
    const now = Date.now();
    // También si el reloj retrocedió (un ajuste de hora): si no, la limpieza no volvería a correr
    if (now - lastSweep >= SWEEP_INTERVAL_MS || now < lastSweep) sweep(now);

    const recent = (hits.get(key)?.stamps ?? []).filter((timestamp) => now - timestamp < windowMs);
    const limited = recent.length + cost > max;
    if (!limited) for (let i = 0; i < cost; i++) recent.push(now);
    hits.set(key, { stamps: recent, windowMs });
    return limited;
}

/**
 * true si la clave ya gastó su cupo, sin anotar un pedido. Para los límites que cuentan solo los pedidos que
 * fallan: se consulta antes de atender y se anota (isRateLimited) recién cuando el pedido falló.
 */
export function hasReachedLimit(key: string, max: number, windowMs: number): boolean {
    const now = Date.now();
    const stamps = hits.get(key)?.stamps ?? [];
    return stamps.filter((timestamp) => now - timestamp < windowMs).length >= max;
}

/** Claves que el límite está siguiendo; solo para las pruebas. */
export function trackedKeys(): string[] {
    return Array.from(hits.keys());
}

// Las filas vencidas se borran a lo sumo una vez por minuto y por instancia, y con margen
// por si el reloj de la base y el de la instancia no coinciden
const SHARED_SWEEP_INTERVAL_MS = 60_000;
const SHARED_SWEEP_MARGIN_MS = 60_000;
let lastSharedSweep = 0;

async function sweepShared(now: number) {
    if (now - lastSharedSweep < SHARED_SWEEP_INTERVAL_MS && now >= lastSharedSweep) return;
    lastSharedSweep = now;
    try {
        await prisma.rateLimitBucket.deleteMany({ where: { resetAt: { lt: new Date(now - SHARED_SWEEP_MARGIN_MS) } } });
    } catch (error) {
        // La limpieza es de mantenimiento: si falla, el límite sigue funcionando igual
        console.error("No se pudieron borrar los límites vencidos", error);
    }
}

/**
 * Límite por clave compartido entre todas las instancias: el contador vive en Postgres (RateLimitBucket).
 * Ventana fija: el primer pedido abre una ventana de `windowMs` y cada pedido suma uno, también los frenados.
 * Una sola sentencia atómica, así dos pedidos simultáneos no pueden leer el mismo contador.
 * Devuelve true cuando el pedido supera `limit`. Si la base falla cuenta en la memoria del proceso
 * (isRateLimited): no deja pasar todo ni tumba el pedido.
 */
export async function isRateLimitedShared(key: string, limit: number, windowMs: number): Promise<boolean> {
    const windowMillis = Math.max(1, Math.ceil(windowMs));
    try {
        // La hora la pone la base, para que todas las instancias midan la ventana con el mismo reloj.
        // resetAt es TIMESTAMP sin zona y Prisma lo lee como UTC: por eso el AT TIME ZONE 'UTC'.
        const rows = await prisma.$queryRaw<{ count: number | bigint }[]>`
            INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
            VALUES (${key}, 1, (now() AT TIME ZONE 'UTC') + (${windowMillis}::bigint * interval '1 millisecond'))
            ON CONFLICT ("key") DO UPDATE SET
                "count" = CASE WHEN "RateLimitBucket"."resetAt" <= (now() AT TIME ZONE 'UTC') THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
                "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" <= (now() AT TIME ZONE 'UTC') THEN EXCLUDED."resetAt" ELSE "RateLimitBucket"."resetAt" END
            RETURNING "count"`;
        const count = Number(rows[0]?.count);
        if (!Number.isFinite(count)) throw new Error("RateLimitBucket no devolvió el contador");

        await sweepShared(Date.now());
        return count > limit;
    } catch (error) {
        console.error("Límite compartido no disponible; se cuenta en memoria", error);
        return isRateLimited(key, limit, windowMs);
    }
}
