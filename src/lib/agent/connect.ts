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
    return {
        // read -s no muestra lo que se pega; la variable no se exporta, así que solo la ve este comando.
        // Encadenado con &&: si la terminal no pudo leer el token, no se registra una conexión vacía
        unix: `printf 'Token: ' && read -rs KW_TOKEN && echo && [ -n "$KW_TOKEN" ] && ${add("$KW_TOKEN")}; unset KW_TOKEN`,
        // Read-Host sin -MaskInput: esa opción no existe en el PowerShell que trae Windows
        powershell: `$kwToken = Read-Host "Token"; if ($kwToken) { ${add("$kwToken")} }; Remove-Variable kwToken`,
    };
}
