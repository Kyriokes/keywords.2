/**
 * HiringRoom, el ATS de muchas empresas argentinas: cada una tiene su portal en <empresa>.hiringroom.com. No publica
 * una API: se usa el paginador del propio portal, que contesta las tarjetas en HTML, y la página de cada aviso. Los
 * micrositios (/jobs/microsite/...) son otra lista y no se leen.
 * Las reglas del sitio salen de freehire (MIT, ver THIRD_PARTY_NOTICES.md). Los parsers son puros.
 */

import type { Seniority } from "@/lib/positions/rules";
import { htmlToText } from "../html";
import { mapLimit } from "../mapLimit";
import type { AtsListing, IngestedJob } from "../sources";

const MAX_PAGES = 10;
/** Detalles que se piden por empresa (un pedido por aviso) y cuántos a la vez, como en SmartRecruiters. */
const MAX_DETAILS = 40;
const CONCURRENCY = 4;
/** Hay avisos listados desde hace años. */
const MAX_AGE_DAYS = 90;
/** Tope de lo que se mira de un campo corto de la tarjeta. */
const MAX_FIELD = 500;
/** Un aviso trae hasta tres secciones: descripción, requisitos y beneficios. */
const MAX_SECTIONS = 10;

/** Subdominios de HiringRoom que no son una empresa. */
const NOT_A_COMPANY = new Set([
    "www", "app", "api", "blog", "admin", "login", "help", "ayuda", "support", "soporte", "status", "mail", "static", "assets", "cdn", "info",
]);

/** La empresa arma el host del pedido: solo un subdominio, sin puntos ni guiones bajos. */
export const isHiringRoomCompany = (name: string) => /^[a-z0-9][a-z0-9-]{0,62}$/.test(name) && !NOT_A_COMPANY.has(name);

export interface HiringRoomCard {
    id: string;
    title: string;
    location: string | null;
    /** "Presencial", "Híbrido" o "Remoto", como lo escribe el portal. */
    workMode: string | null;
    /** "Junior", "Semi Senior", "Senior", y también jefaturas ("Jefe", "Gerencia"). */
    seniority: string | null;
    /** Días desde que se publicó, aproximados: el portal solo dice "Hace 7 meses". null si no se entiende. */
    ageDays: number | null;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const unexpected = () => new Error("Respuesta inesperada de HiringRoom");
const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const line = (html: string) => htmlToText(html).replace(/\s+/g, " ").trim().slice(0, MAX_FIELD);

const UNIT_DAYS: [RegExp, number][] = [
    [/^(segundo|minuto|hora)/, 0],
    [/^dia/, 1],
    [/^semana/, 7],
    [/^mes/, 30],
    [/^ano/, 365],
];

/** "Hoy" → 0, "Ayer" → 1, "Hace 3 días" → 3, "Hace un mes" → 30; null si no se entiende. */
export function hiringRoomAgeDays(text: string): number | null {
    const value = plain(text).trim();
    if (value === "hoy") return 0;
    if (value === "ayer") return 1;
    const [, amount, unit] = value.match(/^hace (\d{1,3}|una?) ([a-z]+)$/) ?? [];
    const days = unit && UNIT_DAYS.find(([pattern]) => pattern.test(unit))?.[1];
    return typeof days === "number" ? days * (/^\d/.test(amount) ? Number(amount) : 1) : null;
}

/** El texto entre el tag que contiene `marker` y el cierre que sigue; null si no está. La primera vez que aparece. */
function textAfter(html: string, marker: RegExp, close: string): string | null {
    const at = html.search(marker);
    const start = at < 0 ? -1 : html.indexOf(">", at);
    const end = start < 0 ? -1 : html.indexOf(close, start);
    return end < 0 ? null : line(html.slice(start + 1, end)) || null;
}

/**
 * Una página del paginador. Cada tarjeta trae sus etiquetas dos veces (una se ve en escritorio y otra en el celular):
 * se lee la primera. Si la respuesta no tiene la forma esperada es un error, no una lista vacía.
 */
export function parseHiringRoomPage(data: unknown): { cards: HiringRoomCard[]; total: number } {
    const body = isObject(data) && data.result === "success" && isObject(data.data) ? data.data : {};
    const { htmlContent: html, total_vacancies: total } = body;
    if (typeof html !== "string" || typeof total !== "number") throw unexpected();

    const links = Array.from(html.matchAll(/href="\/jobs\/get_vacancy\/([0-9a-f]{24})"/g));
    const cards = links.flatMap((link, index): HiringRoomCard[] => {
        const card = html.slice(link.index, links[index + 1]?.index);
        const title = textAfter(card, /name__vacancy/, "</h4>");
        if (!title) return [];
        return [
            {
                id: link[1],
                title,
                location: textAfter(card, /hr-Location-pin/, "</span>"),
                workMode: textAfter(card, /hr-(?:Company|Remote)\b/, "</span>"),
                seniority: textAfter(card, /hr-Campus/, "</span>"),
                ageDays: hiringRoomAgeDays(textAfter(card, /vacancy-time/, "</p>") ?? ""),
            },
        ];
    });
    return { cards, total };
}

/** Dónde termina el contenido de un <div> que empieza en `start`, contando los que tiene adentro. */
function endOfDiv(html: string, start: number): number {
    const tag = /<(\/?)div\b/gi;
    tag.lastIndex = start;
    let depth = 1;
    for (let match = tag.exec(html); match; match = tag.exec(html)) {
        depth += match[1] ? -1 : 1;
        if (depth === 0) return match.index;
    }
    return html.length;
}

/**
 * El texto de la página de un aviso: cada sección con su encabezado ("Requisitos"). Vacío si no tiene texto (los avisos
 * de "Postulación en base") y null si la página no es la de un aviso.
 */
export function parseHiringRoomVacancy(html: string): string | null {
    // Los tramos con tope mantienen el costo lineal: la página es de terceros
    const opener = /<div[^<>]{0,300}job-description-content[^<>]{0,300}>/g;
    const sections: string[] = [];
    let previousEnd = 0;
    let match = opener.exec(html);
    if (!match) return null;
    for (let count = 0; match && count < MAX_SECTIONS; count++, match = opener.exec(html)) {
        const before = html.slice(Math.max(previousEnd, match.index - 1_000), match.index);
        const heading = before.lastIndexOf("<h6");
        previousEnd = endOfDiv(html, opener.lastIndex);
        const text = htmlToText(html.slice(opener.lastIndex, previousEnd));
        if (text) sections.push(heading < 0 ? text : `${line(before.slice(heading))}\n${text}`);
        opener.lastIndex = previousEnd;
    }
    return sections.join("\n\n");
}

export interface HiringRoomRequest {
    get(url: string): Promise<string>;
    post(url: string, form: Record<string, string>): Promise<unknown>;
    /** La búsqueda que pide: cortada, lo leído a medias no vale. */
    signal?: AbortSignal;
}

const statusOf = (error: unknown) => (error instanceof Error ? (error as { status?: unknown }).status : undefined);

/** Las tarjetas de todas las páginas, sin repetir, y si son todas las que el portal dice tener. */
async function listCards(baseUrl: string, request: HiringRoomRequest): Promise<{ cards: HiringRoomCard[]; complete: boolean }> {
    const byId = new Map<string, HiringRoomCard>();
    let total = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
        const form = { selectedPage: String(page), typePortal: "external" };
        const data = await request.post(`${baseUrl}/getVacanciesForPortal/${page}`, form).catch((error: unknown) => {
            // El portal está: un 404 acá es que cambió el sitio, no que la empresa ya no exista
            throw statusOf(error) === 404 ? new Error("HiringRoom no encontró la lista de avisos (404)") : error;
        });
        const read = parseHiringRoomPage(data);
        const before = byId.size;
        for (const card of read.cards) if (!byId.has(card.id)) byId.set(card.id, card);
        total = read.total;
        if (byId.size >= total || byId.size === before) break;
    }
    // Dice que hay avisos y no se reconoció ninguno: cambió el sitio
    if (total > 0 && byId.size === 0) throw unexpected();
    return { cards: Array.from(byId.values()), complete: byId.size === total };
}

const SENIORITY = new Map<string, Seniority>([
    ["junior", "JUNIOR"],
    ["primer empleo", "JUNIOR"],
    ["semi senior", "SEMI_SENIOR"],
    ["senior", "SENIOR"],
]);

/** El lugar con la modalidad adelante, como lo leen los filtros. "Presencial" va aparte, como pista. */
function placeOf({ workMode, location }: HiringRoomCard): Pick<IngestedJob, "location" | "workModeHint"> {
    switch (plain(workMode ?? "")) {
        case "remoto":
            return { location: location ? `Remoto desde ${location}` : "Remoto" };
        case "hibrido":
            return { location: location ? `Híbrido · ${location}` : "Híbrido" };
        case "presencial":
            return { location, workModeHint: "ONSITE" };
        default:
            return { location };
    }
}

/**
 * Los avisos de una empresa. El 404 de su portal se propaga: el paginador sigue listando aunque la empresa lo haya
 * apagado. De los demás se lee el detalle de los más nuevos; los que no se leen (viejos, por el tope o porque
 * fallaron) igual cuentan como publicados.
 */
export async function fetchHiringRoom(board: string, request: HiringRoomRequest): Promise<AtsListing> {
    const company = board.toLowerCase();
    if (!isHiringRoomCompany(company)) throw new Error("No es el nombre de una empresa en HiringRoom");
    const baseUrl = `https://${company}.hiringroom.com/jobs`;
    await request.get(baseUrl);

    const { cards, complete } = await listCards(baseUrl, request);
    const age = (card: HiringRoomCard) => card.ageDays ?? Infinity;
    const wanted = cards
        .filter((card) => card.ageDays === null || card.ageDays <= MAX_AGE_DAYS)
        .sort((a, b) => (age(a) === age(b) ? 0 : age(a) - age(b)))
        .slice(0, MAX_DETAILS);

    const errors: unknown[] = [];
    const jobs = await mapLimit(wanted, CONCURRENCY, async (card): Promise<IngestedJob | null> => {
        const url = `${baseUrl}/get_vacancy/${card.id}`;
        try {
            const description = parseHiringRoomVacancy(await request.get(url));
            if (description === null) throw unexpected();
            if (!description) return null;
            const seniorityHint = SENIORITY.get(plain(card.seniority ?? ""));
            return {
                source: "hiringroom",
                externalId: `${company}:${card.id}`,
                title: card.title,
                company,
                url,
                // Postular pide la cuenta del usuario: no hay formulario aparte
                applyUrl: null,
                description,
                // La antigüedad es aproximada y publishedAt se muestra como exacta: queda sin fecha
                ...placeOf(card),
                ...(seniorityHint && { seniorityHint }),
            };
        } catch (error) {
            // Un 404 es una respuesta: el aviso ya no está
            if (statusOf(error) !== 404) errors.push(error);
            return null;
        }
    });
    request.signal?.throwIfAborted();
    // Sin ningún detalle leído, que se vea como un error y no como una empresa sin ofertas
    if (wanted.length && errors.length === wanted.length) throw errors[0];

    return {
        jobs: jobs.filter((job): job is IngestedJob => job !== null),
        openIds: complete ? cards.map((card) => `${company}:${card.id}`) : null,
    };
}
