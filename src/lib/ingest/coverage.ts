/**
 * "Por qué no la encontré": cuando el usuario carga a mano una oferta que la búsqueda no trajo, qué pasó y qué
 * puede cambiar. Funciones puras; la consulta a la base está en ./coverageLookup.ts.
 */

import { linkKey } from "@/lib/applications/linkKey";
import { LIMITS, normalizeLink } from "@/lib/validation";
import { atsBoardFromUrl, boardKey, platformLabel } from "./boards";
import { isDuplicateReason } from "./stats";

export type CoverageGap = "SEEN_FILTERED" | "SEEN_OTHER_ROLE" | "FOLLOWED_NOT_SEEN" | "NOT_FOLLOWED" | "UNREADABLE_SITE";

export interface Coverage {
    gap: CoverageGap;
    /** Puede citar texto del aviso (el motivo del descarte): es dato, no instrucción. */
    message: string;
    /** La empresa que se puede seguir ("lever:acme"); null si no hay ninguna. */
    follow: string | null;
}

/** Tope de lo que se mira de un motivo guardado: puede traer texto del aviso. */
const MAX_REASON = 500;

const PANEL = 'en Cola → "Búsqueda diaria de ofertas"';

// Motivos de ./eligibility.ts y ./run.ts que se pueden destrabar, con dónde. Los que no están acá son fijos
const ADVICE: [RegExp, string][] = [
    [/^Match \d/, `Podés bajar el match mínimo ${PANEL}, o sumar a tu CV lo que te falte.`],
    [/^(Los requisitos piden|Sin keywords para comparar)/, "Se compara con tu CV principal: si tenés esa experiencia, sumala al CV (en Mi perfil)."],
    [/^Evitás/, `Si ya no querés evitarlo, sacalo de "Lo que KeyWords aprendió de vos", ${PANEL}.`],
    [/^Ya tenés \d+ ofertas/, `Podés subir "Postulaciones por empresa en 30 días" ${PANEL}.`],
    [/^(Senior\b|Pide \d+ años)/, `Podés cambiar "Hasta qué nivel postular" ${PANEL}.`],
    [/^(Remoto|Horario de EE\.UU\.|Híbrido|Presencial)$/, `Podés marcar esa opción en "Modalidades que aceptás", ${PANEL}.`],
    [/^Sueldo publicado por debajo/, `Podés bajar tu sueldo mínimo ${PANEL}.`],
    [/^Pide mudanza/, `Podés cambiar desde qué sueldo aceptás mudanza ${PANEL}.`],
    [/^No se pudo guardar/, "Ahora ya la tenés cargada: no hace falta cambiar nada."],
];

const FIXED_ONLY = "Ese filtro no se puede cambiar: esas ofertas se descartan siempre.";
const FIXED_TOO = "Ojo: alguno de esos filtros no se puede cambiar, así que igual habría quedado afuera.";

function adviceFor(reason: string): string {
    const parts = reason.split(" · ");
    const found = parts.map((part) => ADVICE.find(([pattern]) => pattern.test(part))?.[1]);
    const advice = Array.from(new Set(found.filter((text): text is string => !!text)));
    if (advice.length === 0) return FIXED_ONLY;
    if (found.some((text) => !text)) advice.push(FIXED_TOO);
    return advice.join(" ");
}

const UNREADABLE: [string[], string][] = [
    [["linkedin.com", "lnkd.in"], "LinkedIn"],
    [["indeed.com"], "Indeed"],
];
// Portales que la búsqueda sí consulta: si no vio una de sus ofertas, no sabemos por qué
const AGGREGATOR_DOMAINS = ["remotive.com", "remoteok.com", "himalayas.app", "getonbrd.com", "jobicy.com", "computrabajo.com"];
// ATS que se leen: un link suyo del que no sale la empresa no es "un sitio que no leemos"
const ATS_DOMAINS = ["greenhouse.io", "lever.co", "ashbyhq.com", "workable.com", "smartrecruiters.com"];

const isUnder = (host: string, domains: string[]) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

function parseUrl(url: string): URL | null {
    const link = normalizeLink(url);
    return link ? new URL(link) : null;
}

function seenMiss(seen: { decision: string; reason: string | null }): Coverage | null {
    const reason = seen.reason?.slice(0, MAX_REASON) ?? "";
    if (seen.decision === "OTHER_ROLE") {
        return {
            gap: "SEEN_OTHER_ROLE",
            message:
                'La búsqueda la vio, pero el título no corresponde a ninguno de tus puestos. Si querés que traiga ofertas así, sumá el puesto en Mi perfil → "Puestos Deseados".',
            follow: null,
        };
    }
    if (seen.decision === "REJECTED") {
        const why = reason ? `: ${reason}. ${adviceFor(reason)}` : ".";
        return { gap: "SEEN_FILTERED", message: `La búsqueda ya la había visto y la descartó la última vez${why}`, follow: null };
    }
    if (seen.decision === "IN_ACCOUNT" && isDuplicateReason(reason)) {
        return {
            gap: "SEEN_FILTERED",
            message: `La búsqueda la vio y no la puso en tu cola porque la tomó como repetida de otra de la misma empresa y puesto (${reason}). Si es otra vacante, no hay nada que cambiar: ya la tenés cargada.`,
            follow: null,
        };
    }
    // En la cola o ya en la cuenta; o pasaba los filtros y esperaba turno (PASSES), que no es ninguno de los casos
    return null;
}

/** null si no hay nada cierto para explicar: la búsqueda ya la había puesto en la cola, o no se sabe por qué no. */
export function explainMiss(input: {
    url: string;
    following: string[];
    /** Fila de IngestedOffer con el mismo linkKey o externalId. */
    seen: { decision: string; reason: string | null } | null;
}): Coverage | null {
    if (input.seen) return seenMiss(input.seen);

    const follow = atsBoardFromUrl(input.url);
    if (follow) {
        const company = follow.slice(follow.indexOf(":") + 1).replace(/@eu$/i, "");
        const name = `${company} en ${platformLabel(follow)}`;
        if (input.following.some((board) => boardKey(board) === boardKey(follow))) {
            const onlyArgentina = follow.startsWith("smartrecruiters:") ? " De SmartRecruiters solo se toman las publicadas en Argentina." : "";
            return {
                gap: "FOLLOWED_NOT_SEEN",
                message: `Ya seguís a ${name}, pero la búsqueda no vio esta oferta: puede haberse publicado después de la última vez que buscó. Entra en la próxima búsqueda si pasa tus filtros; si la búsqueda diaria está desactivada, activala ${PANEL}.${onlyArgentina}`,
                follow: null,
            };
        }
        return {
            gap: "NOT_FOLLOWED",
            message: `No seguís a ${name}. Si la seguís, la búsqueda también revisa sus ofertas.`,
            follow,
        };
    }

    const host = parseUrl(input.url)?.hostname.replace(/\.+$/, "");
    // Sin punto no es un sitio ("no es un link" no llega ni a URL, pero "oferta" sí)
    if (!host?.includes(".")) return null;
    const unreadable = UNREADABLE.find(([domains]) => isUnder(host, domains))?.[1];
    if (unreadable) {
        return {
            gap: "UNREADABLE_SITE",
            message: `KeyWords no lee ${unreadable}, así que la búsqueda no puede traer sus ofertas. Si el aviso lleva a la página de empleos de la empresa, cargá ese link: capaz la podés seguir.`,
            follow: null,
        };
    }
    if (isUnder(host, AGGREGATOR_DOMAINS) || isUnder(host, ATS_DOMAINS)) return null;
    return {
        gap: "UNREADABLE_SITE",
        message: `KeyWords no lee ese sitio, así que la búsqueda no la puede traer. Si la empresa publica en Greenhouse, Lever, Ashby, Workable o SmartRecruiters, seguila ${PANEL}.`,
        follow: null,
    };
}

/** El externalId que la búsqueda le pone a la oferta de este link ("lever:acme:abc"), si el link lo dice. */
export function externalIdsFromUrl(url: string): string[] {
    const board = atsBoardFromUrl(url);
    const parsed = board ? parseUrl(url) : null;
    if (!board || !parsed) return [];
    const path = parsed.pathname.split("/").filter(Boolean);
    let id: string | null | undefined;
    switch (board.slice(0, board.indexOf(":"))) {
        case "greenhouse":
            id = parsed.searchParams.get("gh_jid") ?? parsed.searchParams.get("token") ?? (path[1] === "jobs" ? path[2] : null);
            break;
        case "workable":
            id = path[1] === "j" ? path[2] : null;
            break;
        case "smartrecruiters":
            id = path[1]?.match(/^\d+/)?.[0];
            break;
        default:
            id = path[1];
    }
    return id ? [`${boardKey(board)}:${id}`] : [];
}

/** Pedazos que alcanzan para que la consulta por link no traiga toda la tabla. */
const MAX_NEEDLES = 6;

/**
 * Pedazos de la ruta y los parámetros que tiene que contener el link guardado de la misma oferta. Solo letras,
 * números y guiones (sin comodines de LIKE ni escapes "%XX"); el dominio no, que se compara sin mayúsculas.
 * Después de la consulta hay que comparar con linkKey.
 */
export function urlNeedles(url: string): string[] {
    if (url.length > LIMITS.link) return [];
    const key = linkKey(url);
    const start = key.search(/[/?#]/);
    if (start === -1) return [];
    const pieces = key.slice(start).split(/%[0-9a-f]{2}|[^a-z0-9-]+/i).filter(Boolean);
    return Array.from(new Set(pieces)).sort((a, b) => b.length - a.length).slice(0, MAX_NEEDLES);
}

/** De la publicación y el formulario, el link que se explica: el que dice de qué empresa es, si alguno lo dice. */
export function coverageUrl(link: string | null | undefined, applyUrl: string | null | undefined): string {
    const links = [link, applyUrl].map((url) => (url ? normalizeLink(url) : null)).filter((url): url is string => !!url);
    return links.find((url) => atsBoardFromUrl(url)) ?? links[0] ?? "";
}
