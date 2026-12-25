/**
 * Empresas para seguir sugeridas a partir de los links de las ofertas del usuario: si una oferta
 * (o el formulario donde se postuló) está en la página de empleos de un ATS conocido, esa empresa
 * puede tener más vacantes. Funciones puras.
 */

import { LIMITS } from "@/lib/validation";
import { parseAtsBoard, SOURCE_LABELS, type AtsSource } from "./sources";

/** Los ATS con dominio propio, donde la empresa va en la ruta. */
type PathAts = Exclude<AtsSource, "hiringroom">;

// Solo los dominios que leen las APIs de sources.ts. Greenhouse en Europa responde en la misma API que el resto;
// Lever usa otra, que se pide con "@eu" (ver abajo)
const ATS_HOSTS: [RegExp, PathAts][] = [
    [/^(job-boards|boards)(\.eu)?\.greenhouse\.io$/, "greenhouse"],
    [/^jobs(\.eu)?\.lever\.co$/, "lever"],
    [/^jobs\.ashbyhq\.com$/, "ashby"],
    [/^apply\.workable\.com$/, "workable"],
    [/^jobs\.smartrecruiters\.com$/, "smartrecruiters"],
];

/** En HiringRoom la empresa es el subdominio, no la ruta. */
const HIRINGROOM_HOST = /^([a-z0-9-]+)\.hiringroom\.com$/;
/** Un micrositio es otra lista de avisos, que no se lee. */
const HIRINGROOM_MICROSITE = /^\/jobs\/microsite(\/|$)/i;

/** Primeros tramos de ruta que no son el nombre de una empresa ("/embed/job_app", el link corto "/j/..."). */
const NOT_A_BOARD = new Set(["embed", "j"]);

/** Páginas de Greenhouse para incrustar en otro sitio: la empresa va en ?for= ("/embed/job_app?for=acme"). */
const GREENHOUSE_EMBED = /^\/embed\/job_(app|board)\/?$/;

/** "https://jobs.lever.co/Expana/123" → "lever:Expana" (como está escrita en el link); null si el link no es de una página de empleos conocida. */
export function atsBoardFromUrl(url: string): string | null {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }
    const host = parsed.hostname.toLowerCase();
    const company = host.match(HIRINGROOM_HOST)?.[1];
    if (company) return !HIRINGROOM_MICROSITE.test(parsed.pathname) && parseAtsBoard(`hiringroom:${company}`) ? `hiringroom:${company}` : null;

    const source = ATS_HOSTS.find(([pattern]) => pattern.test(host))?.[1];
    if (!source) return null;
    const embedded = source === "greenhouse" && GREENHOUSE_EMBED.test(parsed.pathname);
    const board = embedded ? parsed.searchParams.get("for") : parsed.pathname.split("/").filter(Boolean)[0];
    // La región la decide el dominio: un "@" que venga escrito en el link no es parte del nombre de una empresa
    if (!board || board.includes("@") || NOT_A_BOARD.has(board.toLowerCase())) return null;

    const region = host === "jobs.eu.lever.co" ? "@eu" : "";
    const valid = parseAtsBoard(`${source}:${board}${region}`);
    return valid ? `${valid.source}:${valid.board}` : null;
}

/** Una publicación de un ATS, para pedirla por su API. `board` va como en AtsBoard: como está en el link, con el "@eu" de Lever. */
export interface PostingRef {
    source: AtsSource;
    board: string;
    id: string;
}

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/**
 * Lo que va después de la empresa en el link de una publicación, con el id entre paréntesis. Es una lista blanca: el id
 * va a parar a la dirección que se pide. Las formas salen de career-ops (MIT, ver THIRD_PARTY_NOTICES.md).
 */
const POSTING_PATHS: Record<PathAts, RegExp> = {
    greenhouse: /^jobs\/(\d{1,20})(?:\/apply)?\/?$/,
    lever: new RegExp(`^(${UUID})(?:/apply)?/?$`),
    ashby: new RegExp(`^(${UUID})(?:/application|/apply)?/?$`),
    // En minúsculas no se sabe si es el mismo código
    workable: /^(?:j|jobs\/view)\/([0-9A-Z]{6,20})(?:\/apply)?\/?$/,
    // El id puede venir seguido del título: "744000154726210-dev"
    smartrecruiters: new RegExp(`^(${UUID}|\\d{1,20})(?:-[^/]*)?/?$`),
};
/** "apply.workable.com/api/…" es la API de Workable. */
const isNotACompany = (source: AtsSource, name: string) =>
    NOT_A_BOARD.has(name.toLowerCase()) || (source === "workable" && name.toLowerCase() === "api");
const COMPANY = /^[a-z0-9][a-z0-9._-]{0,99}$/i;
/** Ashby admite espacios en el nombre de la empresa. */
const ASHBY_COMPANY = /^[a-z0-9](?:[a-z0-9._-]|%20){0,99}$/i;
const GREENHOUSE_JOB_EMBED = /^\/embed\/job_app\/?$/;
/** Un tramo "..", también escapado: el link que se lee no sería el que se abre. */
const DOT_DOT = /[\\/](?:\.|%2e){2}(?:[\\/?#]|$)/i;

/** La publicación de un link de Greenhouse, Lever, Ashby, Workable o SmartRecruiters; null si no se sabe con certeza cuál es. */
export function postingRefFromUrl(url: string): PostingRef | null {
    if (url.length > LIMITS.link || DOT_DOT.test(url)) return null;
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }
    const { hostname, pathname, searchParams } = parsed;
    const source = ATS_HOSTS.find(([pattern]) => pattern.test(hostname))?.[1];
    if (!source) return null;

    let [, company, path] = pathname.match(/^\/([^/]+)\/(.+)$/) ?? [];
    if (source === "greenhouse" && GREENHOUSE_JOB_EMBED.test(pathname)) {
        company = searchParams.get("for") ?? "";
        path = `jobs/${searchParams.get("token")}`;
    }
    const id = path?.match(POSTING_PATHS[source])?.[1];
    if (!id || !(source === "ashby" ? ASHBY_COMPANY : COMPANY).test(company) || isNotACompany(source, company)) return null;
    return { source, board: decodeURIComponent(company) + (hostname === "jobs.eu.lever.co" ? "@eu" : ""), id };
}

/**
 * Los avisos de una oferta: el del formulario y, si `link` dice otro, también ese. Con un formulario que no se sabe de qué
 * aviso es no hay ninguno: que `link` ya no esté no dice que el formulario se haya cerrado.
 */
export function postingRefsOf(offer: { applyUrl: string | null; link: string | null }): PostingRef[] {
    const posted = offer.link ? postingRefFromUrl(offer.link) : null;
    if (offer.applyUrl === null) return posted ? [posted] : [];
    const form = postingRefFromUrl(offer.applyUrl);
    if (!form) return [];
    return posted && postingKey(posted) !== postingKey(form) ? [form, posted] : [form];
}

/** La empresa va como está escrita: hay ATS que distinguen mayúsculas, y dos escrituras pueden ser dos empresas. */
export const postingKey = ({ source, board, id }: PostingRef) => `${source}:${board}:${id}`;

/** Un link sin "https://" delante: "jobs.lever.co/acme". Un nombre con punto ("booking.com") no lleva barra. */
const BARE_LINK = /^[a-z0-9-]+(\.[a-z0-9-]+)+\//i;

/**
 * Lo que se pegó en el buscador de empresas, si es un link: la empresa que dice, o null si no es de un portal que
 * se pueda leer. null a secas: no es un link, es un nombre. El link nunca se pide.
 */
export function linkedBoard(text: string): { board: string | null } | null {
    const link = text.trim();
    if (/^https?:\/\//i.test(link)) return { board: atsBoardFromUrl(link) };
    return BARE_LINK.test(link) ? { board: atsBoardFromUrl(`https://${link}`) } : null;
}

// El cuadro de "Empresas a seguir": una por línea, aunque también se aceptan comas
const boardLines = (text: string) => text.split(/[\n,]/).map((line) => line.trim()).filter(Boolean);

/** La identidad de una línea: dos que solo cambian en las mayúsculas son la misma empresa. */
export const boardKey = (line: string) => parseAtsBoard(line)?.key ?? line.trim().toLowerCase();

export const followedKeys = (text: string) => new Set(boardLines(text).map(boardKey));

export const addBoard = (text: string, board: string) => (text.trim() ? `${text.trim()}\n${board}` : board);

export const replaceBoard = (text: string, old: string, board: string) =>
    boardLines(text)
        .map((line) => (boardKey(line) === boardKey(old) ? board : line))
        .join("\n");

/** "lever:acme@eu" → "Lever (Europa)": la de Europa es otra empresa que la de Estados Unidos con el mismo nombre. */
export function platformLabel(follow: string): string {
    const parsed = parseAtsBoard(follow);
    if (!parsed) return follow;
    return /@eu$/i.test(parsed.board) ? `${SOURCE_LABELS[parsed.source]} (Europa)` : SOURCE_LABELS[parsed.source];
}

export interface BoardSuggestion {
    board: string;
    /** Ofertas del usuario que salieron de esa empresa. */
    offers: number;
}

/**
 * Empresas que aparecen en los links de las ofertas y que todavía no se siguen, de la que más
 * ofertas tiene a la que menos. Cada oferta puede traer varios links (publicación y formulario).
 */
export function suggestAtsBoards(offers: (string | null | (string | null)[])[], following: string[], max = 10): BoardSuggestion[] {
    const followed = new Set(following.map((board) => board.trim().toLowerCase()));
    // Por empresa sin mirar mayúsculas; se sugiere la primera escritura que aparece
    const counts = new Map<string, BoardSuggestion>();

    for (const offer of offers) {
        const links = (Array.isArray(offer) ? offer : [offer]).filter((link): link is string => !!link);
        const boards = new Map<string, string>();
        for (const link of links) {
            const board = atsBoardFromUrl(link);
            if (board && !boards.has(board.toLowerCase())) boards.set(board.toLowerCase(), board);
        }
        for (const [key, board] of boards) {
            if (followed.has(key)) continue;
            const suggestion = counts.get(key);
            if (suggestion) suggestion.offers++;
            else counts.set(key, { board, offers: 1 });
        }
    }

    return Array.from(counts.values())
        .sort((a, b) => b.offers - a.offers || a.board.localeCompare(b.board))
        .slice(0, max);
}
