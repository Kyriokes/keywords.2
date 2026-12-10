const INVALID_TARGET = "(DATABASE_URL no definida o inválida)";

function parseUrl(databaseUrl: string | undefined): URL | null {
    try {
        return new URL(databaseUrl ?? "");
    } catch {
        return null;
    }
}

/** Host y nombre de la base a la que apunta DATABASE_URL, sin credenciales, para mostrar antes de escribir. */
export function describeTarget(databaseUrl: string | undefined = process.env.DATABASE_URL): string {
    const url = parseUrl(databaseUrl);
    return url ? `${url.hostname}${url.pathname}` : INVALID_TARGET;
}

/** true solo si la base está en esta misma máquina. Ante la duda (un socket, una red privada) no es local. */
export function isLocalTarget(databaseUrl: string | undefined = process.env.DATABASE_URL): boolean {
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

    if (!parseUrl(databaseUrl)) {
        return { apply: false, error: "DATABASE_URL no está definida o no es válida: no se escribe nada." };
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
