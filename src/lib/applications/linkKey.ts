/**
 * Clave para saber si dos links llevan a la misma oferta. Función pura: no toca la base.
 * Solo iguala lo que no cambia la página que se abre; ante la duda, dos links son ofertas distintas.
 */

/**
 * Parámetros que solo dicen de dónde vino la visita; los demás (id, gh_jid...) pueden ser la oferta.
 * refId y trackingId los agrega LinkedIn, from Indeed y src Ashby. ref y source no: en algunos sitios son la oferta.
 */
const TRACKING_PARAM =
    /^(utm_.*|gclid|dclid|fbclid|msclkid|yclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|gh_src|lever-source|lever-origin|refid|trackingid|from|src)$/;

/**
 * Último segmento que en un ATS es el paso del formulario de la misma oferta (Lever: .../apply, Ashby:
 * .../application). En otros sitios /apply puede ser la página general de postulación, así que solo en estos.
 */
const FORM_STEP: { domain: string; segment: RegExp }[] = [
    { domain: "lever.co", segment: /\/apply$/i },
    { domain: "ashbyhq.com", segment: /\/application$/i },
];

/**
 * En Bumeran y ZonaJobs (las mismas ofertas en los dos) la página se arma solo con el id del final: el resto del
 * último segmento es el título, que puede venir escrito de cualquier forma, o no venir.
 */
const BUMERAN_HOST = /^(bumeran|zonajobs)\.com\.ar$/;
const BUMERAN_AD_PATH = /^\/empleos\/(?:[^/]*-)?(\d+)\.html$/;

/**
 * En HiringRoom el aviso es el id: el portal lo muestra en el subdominio de la empresa y el formulario va en el sitio
 * general, sin decir de qué empresa es (hiringroom.com/jobs/get_vacancy/<id>/candidates/new).
 */
const HIRINGROOM_HOST = /^(?:[a-z0-9-]+\.)?hiringroom\.com$/;
const HIRINGROOM_AD_PATH = /^\/jobs\/get_vacancy\/([0-9a-f]{24})(?:\/candidates\/new)?$/;

/** Anclas que solo mueven la página (al formulario, al principio). Cualquier otra puede ser la ruta de la oferta. */
const SCROLL_FRAGMENT = /^(|app|apply|application|content|top|:~:.*)$/;

/**
 * Forma de comparar un link: sin http/https, sin "www.", sin barra final, sin parámetros de seguimiento ni
 * anclas de posición ni el paso del formulario de Lever, Ashby y HiringRoom. Solo el dominio va en minúsculas: en la ruta y
 * en los parámetros una mayúscula puede ser otra oferta (acortadores, ?id=AbC).
 * Lo que no es una dirección web se compara tal cual, sin distinguir mayúsculas.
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

    // URL ya deja el dominio en minúsculas
    const host = url.host.replace(/^www\./, "");
    let path = url.pathname.replace(/\/+$/, "");
    const bumeranId = BUMERAN_HOST.test(host) ? path.match(BUMERAN_AD_PATH)?.[1] : undefined;
    if (bumeranId) return `bumeran.com.ar/empleos/${bumeranId}.html`;
    const hiringRoomId = HIRINGROOM_HOST.test(host) ? path.match(HIRINGROOM_AD_PATH)?.[1] : undefined;
    if (hiringRoomId) return `hiringroom.com/jobs/get_vacancy/${hiringRoomId}`;
    for (const { domain, segment } of FORM_STEP) {
        if (url.hostname === domain || url.hostname.endsWith(`.${domain}`)) path = path.replace(segment, "");
    }
    const params = url.search
        .slice(1)
        .split("&")
        .filter((param) => param && !TRACKING_PARAM.test(param.split("=")[0].toLowerCase()));
    const query = params.length > 0 ? `?${params.join("&")}` : "";
    const fragment = url.hash.slice(1);
    const hash = SCROLL_FRAGMENT.test(fragment.toLowerCase()) ? "" : `#${fragment}`;
    return `${host}${path}${query}${hash}`;
}
