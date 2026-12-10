import "server-only";

import { hasReachedLimit, isRateLimited } from "@/lib/rateLimit";

/**
 * Freno para los pedidos al servidor MCP que no traen un token válido. Cada token bien formado cuesta una
 * consulta a la base antes de saber si existe, así que sin esto cualquiera podía hacerla trabajar sin límite.
 *
 * Solo se anotan los pedidos que fallan: los de un token válido no gastan este cupo (tienen el suyo, por usuario).
 * Vive en la memoria de cada instancia, sin otra consulta a la base: es un freno, no una garantía exacta.
 */
export const FAILED_AUTH_LIMIT = { max: 20, windowMs: 60_000 };

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const HEX_GROUP = /^[0-9a-f]{1,4}$/;

/** Los ocho bloques de una dirección IPv6, o null si no tiene esa forma. */
function ipv6Groups(ip: string): string[] | null {
    const halves = ip.split("::");
    if (halves.length > 2) return null;
    const head = halves[0] ? halves[0].split(":") : [];
    const tail = halves[1] ? halves[1].split(":") : [];
    const missing = 8 - head.length - tail.length;
    // Sin "::" tienen que venir los ocho; con "::" tiene que faltar al menos uno
    if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
    const groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
    return groups.every((group) => HEX_GROUP.test(group)) ? groups : null;
}

/**
 * A qué cupo va una IP. Una IPv4 es su propio cupo. De una IPv6 cuenta la red (los primeros 64 bits): quien tiene
 * una red tiene millones de direcciones en ella, y con un cupo por dirección lo evadiría cambiando la última parte.
 */
function ipBucket(raw: string): string | null {
    const ip = raw.trim().toLowerCase();
    if (IPV4.test(ip)) return ip;
    // Una IPv4 escrita como IPv6 (::ffff:1.2.3.4) es la misma máquina
    const mapped = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (mapped) return mapped[1];
    const groups = ipv6Groups(ip);
    if (!groups) return null;
    return `${groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":")}::/64`;
}

/**
 * Clave del cupo de pedidos fallidos para este pedido, o null si no hay una IP en la que confiar.
 *
 * Solo se usa la IP que escribe la plataforma: en Vercel, x-real-ip y x-forwarded-for se pisan con la dirección
 * real del cliente. Fuera de ahí esas cabeceras las escribe quien hace el pedido: una clave que elige el cliente
 * se evade cambiándola, y poniendo la IP de otro se le gastaría el cupo a él. Sin IP confiable no se frena.
 */
export function failedAuthKey(headers: Headers, env: Record<string, string | undefined> = process.env): string | null {
    if (env.VERCEL !== "1") return null;
    const ip = headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0];
    const bucket = ip ? ipBucket(ip) : null;
    return bucket ? `mcp-auth:${bucket}` : null;
}

/** true si desde esa IP ya fallaron demasiados pedidos seguidos: se responde sin consultar el token. */
export function isAuthThrottled(key: string | null): boolean {
    return key !== null && hasReachedLimit(key, FAILED_AUTH_LIMIT.max, FAILED_AUTH_LIMIT.windowMs);
}

/** Anota un pedido que no trajo un token válido. */
export function recordFailedAuth(key: string | null): void {
    if (key !== null) isRateLimited(key, FAILED_AUTH_LIMIT.max, FAILED_AUTH_LIMIT.windowMs);
}
