/**
 * "Por qué no la encontré": cuando el usuario carga a mano una oferta que la búsqueda no trajo, qué pasó y qué
 * puede cambiar. Funciones puras; la consulta a la base está en ./coverageLookup.ts.
 */

import { linkKey } from "@/lib/applications/linkKey";
import { LIMITS, normalizeLink } from "@/lib/validation";
import { atsBoardFromUrl, boardKey, platformLabel } from "./boards";
import { SENIOR_MIN_SCORE } from "./eligibility";
import { isDuplicateReason } from "./stats";

export type CoverageGap = "SEEN_FILTERED" | "SEEN_OTHER_ROLE" | "FOLLOWED_NOT_SEEN" | "NOT_FOLLOWED" | "SOURCE_OFF" | "UNREADABLE_SITE";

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

// Los motivos salen de ./eligibility.ts y ./run.ts. Cada texto tiene que ser cierto para todo lo que produce ese motivo
const PREFERENCES = `Si ya no querés evitarlo, sacalo de "Lo que KeyWords aprendió de vos", ${PANEL}.`;
const BY_LEVEL = `Con "Cualquier nivel menos liderazgo", en "Hasta qué nivel postular" (${PANEL}), no se descartan por nivel ni por años.`;
const MODE = `en "Modalidades que aceptás", ${PANEL}`;

/** Motivos que algún ajuste destraba. */
const ADVICE: [RegExp, (match: RegExpMatchArray) => string][] = [
    [/^Match (\d+)% \(mínimo (\d+)%\)/, ([, score, minimum]) => matchAdvice(Number(score), Number(minimum))],
    [
        /^Los requisitos piden/,
        () => "Se compara con tu CV principal: si manejás alguna de esas tecnologías, sumala al CV (en Mi perfil).",
    ],
    [
        // Puede ser por el aviso (no hay qué hacer) o porque el CV no tiene tecnologías reconocidas
        /^Sin keywords para comparar/,
        () => "Puede ser que el aviso no nombre tecnologías que KeyWords reconozca (ahí no hay ajuste) o que tu CV principal no tenga ninguna: revisalo en Mi perfil.",
    ],
    [/^Evitás/, () => PREFERENCES],
    [
        /^Ya tenés \d+ ofertas/,
        () => `El tope es "Postulaciones por empresa en 30 días" (${PANEL}) y va hasta ${LIMITS.maxPerCompanyPerMonth}; lo que ya tenés cuenta durante 30 días.`,
    ],
    [/^(Senior$|Senior: pide|Pide \d+ años)/, () => BY_LEVEL],
    [/^(Remoto|Horario de EE\.UU\.)$/, () => `Podés marcar esa opción ${MODE}.`],
    [/^(Híbrido|Presencial)$/, () => `Podés marcar esa opción ${MODE}; además tienen que ser en Buenos Aires.`],
    [
        /^Presencial según la publicación$/,
        () => `El aviso no dice la modalidad y el portal lo tiene como presencial (en Bumeran y ZonaJobs eso viene marcado por defecto). Podés marcar esa opción ${MODE}; además tienen que ser en Buenos Aires.`,
    ],
    [/^Sueldo publicado por debajo/, () => `Podés bajar "Sueldo mínimo (USD por mes)" hasta ese monto, ${PANEL}.`],
    [
        /^Pide mudanza$/,
        () => `Con "Aceptar mudanza si el sueldo publicado supera" (${PANEL}) entran solo si el aviso publica un sueldo en dólares mayor al que pongas.`,
    ],
    [
        /^Pide mudanza \(sueldo/,
        () => `Entraría con un monto menor que ese sueldo en "Aceptar mudanza si el sueldo publicado supera", ${PANEL}.`,
    ],
];

/** Sin sueldo publicado, el monto de mudanza no cambia nada: no alcanza con decir que es un filtro fijo. */
const NO_SALARY = /^Pide mudanza sin sueldo publicado$/;
const NO_SALARY_ADVICE = "El aviso no publica un sueldo mínimo en dólares, así que cambiar tu monto de mudanza no la destraba.";

/** Motivos que se descartan siempre, con cualquier configuración. */
const FIXED = /^(Aviso en otro idioma|Solo para |Pide ciudadanía|Exige vivir en |Pide permiso de trabajo|Puesto de liderazgo|No es una vacante|Sin sueldo$|Tareas para entrenar IA|(Híbrido|Presencial|Presencial según la publicación,) fuera de Buenos Aires|Pide \p{Ll}+$)/u;

const FIXED_ONLY = "Ese filtro no se puede cambiar: esas ofertas se descartan siempre.";
const FIXED_TOO = "Ojo: alguno de esos motivos no se destraba con ningún ajuste, así que una oferta así igual queda afuera.";

function matchAdvice(score: number, minimum: number): string {
    const advice = `Podés bajar "Match mínimo con tu CV" (${PANEL}) o sumar a tu CV lo que te falte.`;
    // A un Senior con la política flexible se le piden 60 aunque el mínimo del usuario sea menor (eligibility.ts)
    if (score >= SENIOR_MIN_SCORE || minimum < SENIOR_MIN_SCORE) return advice;
    return `${advice} Si el puesto es Senior y usás "Jr y SSr; Senior si piden hasta 5 años y el match es alto", se le pide ${SENIOR_MIN_SCORE}%: ahí bajarlo no alcanza (con "Cualquier nivel menos liderazgo" ese piso no se aplica).`;
}

/** Qué hacer con un motivo de descarte; vacío si no se sabe. La oferta ya está cargada: vale para las próximas. */
function adviceFor(reason: string): string {
    const advice = new Set<string>();
    let blocked = false;
    let noSalary = false;
    for (const part of reason.split(" · ")) {
        const rule = ADVICE.find(([pattern]) => pattern.test(part));
        if (rule) advice.add(rule[1](part.match(rule[0])!));
        else if (NO_SALARY.test(part)) noSalary = true;
        else if (FIXED.test(part)) blocked = true;
    }
    const notes = noSalary ? [NO_SALARY_ADVICE] : [];
    if (advice.size) return ["Para las próximas parecidas:", ...advice, ...notes, ...(blocked || noSalary ? [FIXED_TOO] : [])].join(" ");
    return notes[0] ?? (blocked ? FIXED_ONLY : "");
}

const UNREADABLE: [string[], string][] = [
    [["linkedin.com", "lnkd.in"], "LinkedIn"],
    [["indeed.com"], "Indeed"],
];
// Portales que la búsqueda sí consulta: si no vio una de sus ofertas, no sabemos por qué
const AGGREGATOR_DOMAINS = ["remotive.com", "remoteok.com", "himalayas.app", "getonbrd.com", "jobicy.com", "computrabajo.com"];
/** Se leen solo si el usuario marca la fuente: viene apagada. */
const BUMERAN_DOMAINS = ["bumeran.com.ar", "zonajobs.com.ar"];
// ATS que se leen: un link suyo del que no sale la empresa no es "un sitio que no leemos"
const ATS_DOMAINS = ["greenhouse.io", "lever.co", "ashbyhq.com", "workable.com", "smartrecruiters.com", "hiringroom.com"];

/** Parámetros que solo usan los ATS que se leen para mostrar una oferta en el sitio de la empresa. */
const ATS_PARAMS = ["gh_jid", "ashby_jid"];

/** Lo que no se lee de un ATS aunque se siga a la empresa. */
const ATS_LIMITS: Record<string, string> = {
    smartrecruiters: " De SmartRecruiters solo se toman las publicadas en Argentina.",
    hiringroom: " De HiringRoom solo se leen las de los últimos 90 días que, por el título, son de un puesto que KeyWords conoce, y hasta 40 por empresa.",
};

const isUnder = (host: string, domains: string[]) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

function parseUrl(url: string): URL | null {
    const link = normalizeLink(url);
    return link ? new URL(link) : null;
}

function seenMiss(seen: { decision: string; reason: string | null }): Coverage | null {
    const reason = seen.reason?.slice(0, MAX_REASON) ?? "";
    const filtered = (message: string): Coverage => ({ gap: "SEEN_FILTERED", message, follow: null });
    if (seen.decision === "OTHER_ROLE") {
        return {
            gap: "SEEN_OTHER_ROLE",
            // El título puede no estar entre los roles que se pueden elegir: no se promete que se pueda sumar
            message:
                'La búsqueda la vio, pero no reconoció el título como uno de tus puestos. Si ese rol se puede elegir en Mi perfil → "Puestos Deseados", sumalo para que traiga ofertas así.',
            follow: null,
        };
    }
    if (seen.decision === "REJECTED") {
        if (reason.startsWith("No se pudo guardar")) {
            const detail = reason.replace(/^No se pudo guardar:?\s*/, "").replace(/\.$/, "");
            return filtered(`La búsqueda la había visto pero no la pudo guardar (${detail}). Ahora ya la tenés cargada.`);
        }
        if (!reason) return filtered("La búsqueda ya la había visto y la descartó la última vez.");
        const advice = adviceFor(reason);
        const end = /[.!?]$/.test(reason) ? "" : ".";
        return filtered(`La búsqueda ya la había visto y la descartó la última vez: ${reason}${end}${advice && ` ${advice}`}`);
    }
    if (seen.decision === "IN_ACCOUNT" && isDuplicateReason(reason)) {
        return filtered(
            `La búsqueda la vio y no la puso en tu cola porque la tomó como repetida de otra de la misma empresa y puesto (${reason}). Si es otra vacante, no hay nada que cambiar: ya la tenés cargada.`
        );
    }
    // En la cola o ya en la cuenta; o pasaba los filtros y esperaba turno (PASSES), que no es ninguno de los casos
    return null;
}

/** null si no hay nada cierto para explicar: la búsqueda ya la había puesto en la cola, o no se sabe por qué no. */
export function explainMiss(input: {
    url: string;
    following: string[];
    /** Portales que tiene marcados. */
    sources?: string[];
    /** Fila de IngestedOffer con el mismo linkKey o externalId. */
    seen: { decision: string; reason: string | null } | null;
}): Coverage | null {
    if (input.seen) return seenMiss(input.seen);

    const follow = atsBoardFromUrl(input.url);
    if (follow) {
        const company = follow.slice(follow.indexOf(":") + 1).replace(/@eu$/i, "");
        const name = `${company} en ${platformLabel(follow)}`;
        const limits = ATS_LIMITS[follow.slice(0, follow.indexOf(":"))] ?? "";
        if (input.following.some((board) => boardKey(board) === boardKey(follow))) {
            return {
                gap: "FOLLOWED_NOT_SEEN",
                message: `Ya seguís a ${name}, pero la búsqueda no había visto esta oferta (puede haberse publicado después de la última vez que buscó). Como ya la tenés cargada, no la va a volver a sumar; las otras ofertas de la empresa entran si son de tus puestos y pasan tus filtros. Si la búsqueda diaria está desactivada, activala ${PANEL}.${limits}`,
                follow: null,
            };
        }
        return {
            gap: "NOT_FOLLOWED",
            message: `No seguís a ${name}. Si la seguís, la búsqueda también revisa sus otras ofertas.${limits}`,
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
            message: `KeyWords no lee ${unreadable}, así que la búsqueda no puede traer las ofertas publicadas ahí. Si la empresa publica en Greenhouse, Lever, Ashby, Workable, SmartRecruiters o HiringRoom, seguila ${PANEL}.`,
            follow: null,
        };
    }
    if (isUnder(host, AGGREGATOR_DOMAINS) || isUnder(host, ATS_DOMAINS)) return null;
    if (isUnder(host, BUMERAN_DOMAINS)) {
        if (input.sources?.includes("bumeran")) return null;
        return {
            gap: "SOURCE_OFF",
            message: `No tenés marcado el portal "Bumeran y ZonaJobs", así que la búsqueda no trae sus ofertas. Si te sirve, marcalo en "Portales", ${PANEL}.`,
            follow: null,
        };
    }
    // Página propia de una empresa que usa Greenhouse o Ashby: esas ofertas sí las puede traer
    const params = parseUrl(input.url)!.searchParams;
    if (ATS_PARAMS.some((param) => params.has(param))) return null;
    return {
        gap: "UNREADABLE_SITE",
        message: `KeyWords no lee ese sitio. Si la empresa publica en Greenhouse, Lever, Ashby, Workable, SmartRecruiters o HiringRoom, seguila ${PANEL}.`,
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
        case "hiringroom":
            id = path[1] === "get_vacancy" ? path[2] : null;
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
