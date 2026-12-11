import type { ApplyMode } from "@/lib/validation";

/**
 * Portales donde el agente no puede postular: piden crear una cuenta (Workday, HiringRoom, JobLeads...),
 * tienen CAPTCHA (EmpleosIT), cobran por abrir el link (Remote OK) o sus condiciones no permiten
 * automatizar (LinkedIn, Indeed). Esas ofertas las envía el usuario.
 */
const MANUAL_DOMAINS = [
    "myworkdayjobs.com",
    "workday.com",
    "hiringroom.com",
    "computrabajo.com",
    "bumeran.com.ar",
    "zonajobs.com.ar",
    "icims.com",
    "taleo.net",
    "successfactors.com",
    "successfactors.eu",
    "careers.capgemini.com",
    "oraclecloud.com",
    "linkedin.com",
    // El acortador de LinkedIn: sus links llevan a LinkedIn
    "lnkd.in",
    "indeed.com",
    "empleosit.com.ar",
    "jobleads.com",
    "appcast.io",
    "remoteok.com",
];

/**
 * ATS cuyo formulario se completa sin crear una cuenta: si el link es de uno de estos, el destino de los
 * datos es una herramienta de selección conocida. No garantiza que la cuenta sea de la empresa del aviso: en
 * varios cualquiera abre una. Cualquier otro dominio es un portal o un sitio que eligió quien publicó el aviso.
 */
const KNOWN_ATS_DOMAINS = [
    "greenhouse.io",
    "lever.co",
    "ashbyhq.com",
    "workable.com",
    "smartrecruiters.com",
    "breezy.hr",
    "bamboohr.com",
    "recruitee.com",
    "teamtailor.com",
    "personio.com",
    "personio.de",
    "jobvite.com",
    "pinpointhq.com",
    "rippling.com",
];

const isUnder = (host: string, domains: string[]) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

/**
 * Dominio de un link http(s), en minúsculas y sin el punto final de un nombre completo ("linkedin.com." es
 * linkedin.com: sin quitarlo esquivaba las listas); null si no es un link válido.
 */
function hostOf(url: string | null | undefined): string | null {
    if (!url) return null;
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
        return parsed.hostname.toLowerCase().replace(/\.+$/, "") || null;
    } catch {
        return null;
    }
}

/**
 * Quién envía la postulación según el dominio del formulario. Un link que no se puede leer como dirección
 * web (sin esquema, mal escrito, un mailto) no es un formulario que el agente pueda completar: queda manual.
 * Quien guarda un link lo normaliza antes (normalizeLink) para que "www.sitio.com/oferta" tenga dominio.
 */
export function applyModeForUrl(url: string): ApplyMode {
    const host = hostOf(url);
    if (!host) return "UNSUPPORTED";
    return isUnder(host, MANUAL_DOMAINS) ? "UNSUPPORTED" : "EXTERNAL_FORM";
}

/**
 * Si una oferta la tiene que enviar el usuario mirando sus dos links, ya normalizados: alcanza con que la
 * publicación o el formulario estén en un portal manual. Una oferta sin links no dice nada.
 */
export function isManualOffer(link: string | null | undefined, applyUrl: string | null | undefined): boolean {
    return [link, applyUrl].some((url) => !!url && applyModeForUrl(url) === "UNSUPPORTED");
}

/** A dónde van los datos de una postulación: el dominio del formulario y si es un ATS conocido. */
export interface ApplyDestination {
    host: string | null;
    knownAts: boolean;
}

export function applyDestination(url: string | null | undefined): ApplyDestination {
    const host = hostOf(url);
    if (!host) return { host: null, knownAts: false };
    return { host, knownAts: !isUnder(host, MANUAL_DOMAINS) && isUnder(host, KNOWN_ATS_DOMAINS) };
}

/**
 * Si el link del formulario que informa el agente es un destino conocido para una oferta que sigue abierta:
 * un ATS de la lista, un portal manual de la lista o el mismo sitio que la oferta ya tenía. Cualquier otro
 * dominio lo eligió quien publicó el aviso (o la página a la que el aviso llevó al agente).
 */
export function isKnownFormDestination(formUrl: string, currentUrl: string | null | undefined): boolean {
    const host = hostOf(formUrl);
    if (!host) return false;
    return isUnder(host, KNOWN_ATS_DOMAINS) || isUnder(host, MANUAL_DOMAINS) || host === hostOf(currentUrl);
}
