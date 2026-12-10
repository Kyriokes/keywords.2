/**
 * Clave para saber si dos links llevan a la misma oferta. Función pura: no toca la base.
 * Solo iguala lo que no cambia la página que se abre; ante la duda, dos links son ofertas distintas.
 */

/** Parámetros que solo dicen de dónde vino la visita; los demás (id, gh_jid...) pueden ser la oferta. */
const TRACKING_PARAM = /^(utm_.*|gclid|dclid|fbclid|msclkid|yclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|gh_src|lever-source|lever-origin)$/;

/** Anclas que solo mueven la página (al formulario, al principio). Cualquier otra puede ser la ruta de la oferta. */
const SCROLL_FRAGMENT = /^(|app|apply|application|content|top|:~:.*)$/;

/**
 * Forma de comparar un link: sin http/https, sin "www.", sin barra final, sin parámetros de seguimiento ni
 * anclas de posición, y en minúsculas (los links ya se comparaban sin distinguir mayúsculas).
 * Lo que no es una dirección web se compara tal cual.
 */
export function linkKey(link: string): string {
    const trimmed = link.trim();
    // Igual que normalizeLink: un link sin esquema se asume https
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let url: URL;
    try {
        url = new URL(withScheme);
    } catch {
        return trimmed.toLowerCase();
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return trimmed.toLowerCase();

    const host = url.host.replace(/^www\./, "");
    const path = url.pathname.replace(/\/+$/, "");
    const params = url.search
        .slice(1)
        .split("&")
        .filter((param) => param && !TRACKING_PARAM.test(param.split("=")[0].toLowerCase()));
    const query = params.length > 0 ? `?${params.join("&")}` : "";
    const fragment = url.hash.slice(1);
    const hash = SCROLL_FRAGMENT.test(fragment.toLowerCase()) ? "" : `#${fragment}`;
    return `${host}${path}${query}${hash}`.toLowerCase();
}
