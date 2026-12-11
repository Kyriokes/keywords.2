const INVALID_TARGET = "(DATABASE_URL no definida o inválida)";

function parseUrl(databaseUrl: string | undefined): URL | null {
    try {
        return new URL(databaseUrl ?? "");
    } catch {
        return null;
    }
}

/**
 * Conexión por socket unix ("postgresql://u@/base?host=/var/run/postgresql"): la ruta del socket y la
 * base. `new URL` no acepta un host vacío con usuario, así que se lee a mano. Si la URL también trae
 * un host ("u@localhost/base?host=/ruta"), Prisma usa igual el socket del parámetro.
 */
function parseSocket(databaseUrl: string | undefined): { socket: string; database: string } | null {
    const match = /^postgres(?:ql)?:\/\/[^/?#]*\/([^?#]*)\?([^#]*)/i.exec(databaseUrl ?? "");
    if (!match) return null;
    let socket: string | null;
    let database: string;
    try {
        socket = new URLSearchParams(match[2]).get("host");
        database = decodeURIComponent(match[1]);
    } catch {
        return null;
    }
    return socket?.startsWith("/") ? { socket: socket.replace(/\/+$/, ""), database } : null;
}

/** Host y nombre de la base a la que apunta DATABASE_URL, sin credenciales, para mostrar antes de escribir. */
export function describeTarget(databaseUrl: string | undefined = process.env.DATABASE_URL): string {
    const socket = parseSocket(databaseUrl);
    if (socket) return `socket:${socket.socket}/${socket.database}`;
    const url = parseUrl(databaseUrl);
    return url ? `${url.hostname}${url.pathname}` : INVALID_TARGET;
}

/**
 * true solo si la base está en esta misma máquina. Ante la duda no es local: tampoco un socket unix,
 * que puede ser un proxy hacia una base remota (por ejemplo, la de producción).
 */
export function isLocalTarget(databaseUrl: string | undefined = process.env.DATABASE_URL): boolean {
    if (parseSocket(databaseUrl)) return false;
    const host = parseUrl(databaseUrl)?.hostname.toLowerCase();
    return host === "localhost" || host === "[::1]" || (!!host && /^127(\.\d{1,3}){3}$/.test(host));
}

export interface ScriptRun {
    /** true si el script puede escribir; false si simula o si tiene que cortar. */
    apply: boolean;
    /** Por qué no puede escribir aunque se pidió --apply; null si no hay problema. */
    error: string | null;
}

/**
 * Decide si un script del diccionario escribe. Sin `--apply` siempre simula. Con `--apply` escribe
 * en una base local; en cualquier otra (un `.env` que quedó apuntando a producción) exige además
 * `--target=<host>/<base>` igual a lo que muestra `describeTarget`, para que escribir ahí sea a propósito.
 */
export function resolveRun(argv: string[], databaseUrl: string | undefined = process.env.DATABASE_URL): ScriptRun {
    if (!argv.includes("--apply") || argv.includes("--dry-run")) return { apply: false, error: null };

    if (!parseUrl(databaseUrl) && !parseSocket(databaseUrl)) {
        return {
            apply: false,
            error:
                "No se pudo interpretar DATABASE_URL (o no está definida): no se escribe nada. Para un socket unix, " +
                "escribila como postgresql://usuario@localhost/base?host=/ruta/del/socket " +
                "y aplicá con --target=socket:/ruta/del/socket/base.",
        };
    }
    if (isLocalTarget(databaseUrl)) return { apply: true, error: null };

    const target = describeTarget(databaseUrl);
    const named = argv.find((arg) => arg.startsWith("--target="))?.slice("--target=".length);
    if (named === target) return { apply: true, error: null };

    return {
        apply: false,
        error:
            `La base ${target} no es local: no se escribe nada. ` +
            `Si de verdad querés aplicar los cambios ahí, repetí el comando con --apply --target=${target}`,
    };
}
