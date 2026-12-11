// Lo que la pantalla "Conectar Claude Code" le da al usuario junto con su token. Sin dependencias del servidor:
// lo usa también el componente del navegador.

interface HeaderReader {
    get(name: string): string | null;
}

interface SiteAddress {
    /** Dirección pública del sitio, sin barra final. */
    url: string;
    /** true si sale de la configuración del despliegue y no del valor por defecto. */
    configured: boolean;
}

/** Prefijo de los tokens (AGENT_TOKEN_PREFIX en tokens.ts, que no se puede importar en el navegador). */
const TOKEN_PREFIX = "kw_";

/** Un host como lo manda un navegador: nombre o IP, con puerto opcional. Nada que una terminal interprete. */
const PLAIN_HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i;

/**
 * URL del servidor MCP que acompaña al token. A esa dirección viaja el token en cada llamada, así que sale del
 * dominio configurado para el sitio y no de las cabeceras del pedido: entrando por un preview o por otro dominio,
 * el comando copiado mandaría el token a ese host. Sin dominio configurado (desarrollo local) se usa el host del
 * pedido, y si no tiene forma de host se vuelve a la dirección conocida.
 */
export function mcpServerUrl(requestHeaders: HeaderReader, site: SiteAddress): string {
    const known = `${site.url}/api/mcp`;
    if (site.configured) return known;

    const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "";
    if (!PLAIN_HOST.test(host)) return known;
    const forwarded = requestHeaders.get("x-forwarded-proto")?.split(",")[0].trim();
    const protocol = forwarded === "http" || forwarded === "https" ? forwarded : host.startsWith("localhost") ? "http" : "https";
    return `${protocol}://${host}/api/mcp`;
}

export interface ConnectCommands {
    /** Para bash y zsh (macOS, Linux, WSL). */
    unix: string;
    /** Para PowerShell en Windows. */
    powershell: string;
}

/**
 * Comandos para registrar el servidor MCP en Claude Code. No llevan el token escrito: lo piden al correr y lo leen
 * de una variable de la terminal, que se borra al terminar. Con el token dentro del comando, quedaba guardado en
 * el historial de la terminal durante todo el tiempo que vale.
 */
export function connectCommands(mcpUrl: string): ConnectCommands {
    const add = (token: string) => `claude mcp add --transport http --scope user keywords ${mcpUrl} --header "Authorization: Bearer ${token}"`;
    // Como read -s no muestra nada, es fácil pegar otra cosa (el propio comando, si se copió después del token):
    // solo se registra lo que empieza como un token, y si no, se avisa en vez de guardar una conexión rota o vacía
    const notAToken = `Eso no es un token de KeyWords (empieza con ${TOKEN_PREFIX}). Copiá el token de la página y volvé a correr el comando.`;
    return {
        // La variable no se exporta, así que solo la ve este comando
        unix: `printf 'Token: ' && read -rs KW_TOKEN; echo; case "$KW_TOKEN" in ${TOKEN_PREFIX}*) ${add("$KW_TOKEN")} ;; *) echo '${notAToken}' ;; esac; unset KW_TOKEN`,
        // Read-Host sin -MaskInput: esa opción no existe en el PowerShell que trae Windows
        powershell: `$kwToken = Read-Host "Token"; if ($kwToken -like '${TOKEN_PREFIX}*') { ${add("$kwToken")} } else { Write-Host '${notAToken}' }; Remove-Variable kwToken`,
    };
}
