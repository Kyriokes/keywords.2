/**
 * HiringRoom, el ATS de muchas empresas argentinas: cada una tiene su portal en <empresa>.hiringroom.com. No publica
 * una API: se usa el paginador del propio portal, que contesta las tarjetas en HTML, y la página de cada aviso. Los
 * micrositios (/jobs/microsite/...) son otra lista y no se leen.
 * Las reglas del sitio salen de freehire (MIT, ver THIRD_PARTY_NOTICES.md). Los parsers son puros.
 */

import type { Seniority } from "@/lib/positions/rules";
import { htmlToText } from "../html";
import { mapLimit } from "../mapLimit";
import { guardCard, guardSections, visibleText, withCardFindings, type GuardedText, type GuardFinding, type PostingSection } from "../postingGuard";
import type { AtsListing, SourceJob } from "../sources";

const MAX_PAGES = 10;
/** Detalles que se piden por empresa (un pedido por aviso) y cuántos a la vez, como en SmartRecruiters. */
const MAX_DETAILS = 40;
const CONCURRENCY = 4;
/** Lo que puede tardar una empresa: sobra para todos sus pedidos, y si se cuelga no se lleva el tiempo de las demás. */
const COMPANY_BUDGET_MS = 25_000;
/** Hay avisos listados desde hace años. */
const MAX_AGE_DAYS = 90;
/** Tope de lo que se mira de un campo corto de la tarjeta. */
const MAX_FIELD = 500;
/** Un nombre de empresa más largo no es un nombre. */
const MAX_COMPANY = 100;
/** Un aviso trae hasta tres secciones: descripción, requisitos y beneficios. */
const MAX_SECTIONS = 10;

/** Subdominios de HiringRoom que no son una empresa. */
const NOT_A_COMPANY = new Set([
    "www", "app", "api", "blog", "admin", "login", "help", "ayuda", "support", "soporte", "status", "mail", "static", "assets", "cdn", "info",
    "candidates", "cuenta",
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
    /** Una orden escrita con caracteres invisibles en la tarjeta: ya no está en los demás campos. */
    findings?: GuardFinding[];
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const unexpected = () => new Error("Respuesta inesperada de HiringRoom");
const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const line = (html: string) => visibleText(htmlToText(html)).replace(/\s+/g, " ").trim().slice(0, MAX_FIELD);

const UNIT_DAYS: [RegExp, number][] = [
    [/^(momento|segundo|minuto|hora)/, 0],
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
    const [, amount, unit] = value.match(/^hace (\d{1,3}|un[ao]?s?) ([a-z]+)$/) ?? [];
    const days = unit && UNIT_DAYS.find(([pattern]) => pattern.test(unit))?.[1];
    // "Unos días" no dice cuántos; "unos minutos" es hoy igual
    if (typeof days !== "number" || (days > 0 && amount.endsWith("s"))) return null;
    return days * (/^\d/.test(amount) ? Number(amount) : 1);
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
        const findings = guardCard(htmlToText(card));
        return [
            {
                id: link[1],
                title,
                location: textAfter(card, /hr-Location-pin/, "</span>"),
                workMode: textAfter(card, /hr-(?:Company|Remote)\b/, "</span>"),
                seniority: textAfter(card, /hr-Campus/, "</span>"),
                ageDays: hiringRoomAgeDays(textAfter(card, /vacancy-time/, "</p>") ?? ""),
                ...(findings.length && { findings }),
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
export function parseHiringRoomVacancy(html: string): GuardedText | null {
    // Los tramos con tope mantienen el costo lineal: la página es de terceros
    const opener = /<div[^<>]{0,300}job-description-content[^<>]{0,300}>/g;
    const sections: PostingSection[] = [];
    let previousEnd = 0;
    let match = opener.exec(html);
    if (!match) return null;
    for (let count = 0; match && count < MAX_SECTIONS; count++, match = opener.exec(html)) {
        const before = html.slice(Math.max(previousEnd, match.index - 1_000), match.index);
        const heading = before.lastIndexOf("<h6");
        previousEnd = endOfDiv(html, opener.lastIndex);
        sections.push({
            heading: heading < 0 ? null : line(before.slice(heading)),
            raw: html.slice(opener.lastIndex, previousEnd),
            format: "html",
        });
        opener.lastIndex = previousEnd;
    }
    return guardSections(sections);
}

/** De quién puede ser un aviso según su título: de los puestos de este perfil, de los que puede elegir otro, o de nadie. */
export type TitleInterest = "MINE" | "OTHERS" | "NONE";

/**
 * El nombre de la empresa, que solo está en el título de la página de un aviso: "Nuevas oportunidades de empleo:
 * <título> en <empresa>". null si no tiene exactamente esa forma, con el título de la tarjeta.
 */
export function parseHiringRoomCompany(html: string, title: string): string | null {
    const text = textAfter(html, /<title\b/, "</title>") ?? "";
    const start = text.indexOf(": ") + 2;
    const lead = `${title} en `;
    if (start < 2 || !text.startsWith(lead, start)) return null;
    const company = text.slice(start + lead.length);
    return company && company.length <= MAX_COMPANY ? company : null;
}

/** Como la de los demás ATS, con las ofertas todavía sin pasar por job(). */
export type HiringRoomListing = Omit<AtsListing, "jobs"> & { jobs: SourceJob[] };

export interface HiringRoomRequest {
    get(url: string, abort: AbortSignal): Promise<string>;
    post(url: string, form: Record<string, string>, abort: AbortSignal): Promise<unknown>;
    /** La búsqueda que pide: cortada, lo leído a medias no vale. */
    signal?: AbortSignal;
    /** Hasta cuándo se puede pedir (ms desde 1970), si la búsqueda tiene un tope: después se usa lo leído. */
    end?: number;
    /** Se mira antes de pedir el detalle; sin esto se piden todos. La lectura la comparten varios perfiles. */
    titleInterest?(title: string): Promise<TitleInterest>;
    /** El nombre de la empresa en el directorio, por si no se puede leer de ningún aviso; null si no figura. */
    directoryName?(company: string): Promise<string | null>;
}

const statusOf = (error: unknown) => (error instanceof Error ? (error as { status?: unknown }).status : undefined);

/**
 * `outOfTime`: lo cortó el tope de la búsqueda, así que no se le da como respuesta del sitio a otra con más tiempo. Lo
 * que corta el tope propio de la empresa sí se comparte: pedirlo de nuevo tardaría lo mismo.
 */
const noTimeError = (outOfTime: boolean) => Object.assign(new Error("No alcanzó el tiempo para leer los avisos de HiringRoom"), { outOfTime });

interface CardList {
    cards: HiringRoomCard[];
    /** Son todas las que el portal dice tener. */
    complete: boolean;
    /** Por qué no se leyeron las páginas que faltan, si una falló. */
    failure?: unknown;
}

/** Las tarjetas de todas las páginas, sin repetir. Si falla la primera es un error; si falla otra, vale lo leído. */
async function listCards(readPage: (page: number) => Promise<unknown>): Promise<CardList> {
    const byId = new Map<string, HiringRoomCard>();
    let total = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
        let read: ReturnType<typeof parseHiringRoomPage>;
        try {
            read = parseHiringRoomPage(await readPage(page));
        } catch (error) {
            // El portal está: un 404 acá es que cambió el sitio, no que la empresa ya no exista
            const failure = statusOf(error) === 404 ? new Error("HiringRoom no encontró la lista de avisos (404)") : error;
            if (page === 1) throw failure;
            return { cards: Array.from(byId.values()), complete: false, failure };
        }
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

/** El lugar con la modalidad adelante, como lo leen los filtros. La elige la empresa: manda sobre el texto del aviso. */
function placeOf({ workMode, location }: HiringRoomCard): string | null {
    switch (plain(workMode ?? "")) {
        case "remoto":
            return location ? `Remoto desde ${location}` : "Remoto";
        case "hibrido":
            return location ? `Híbrido · ${location}` : "Híbrido";
        case "presencial":
            return location ? `Presencial · ${location}` : "Presencial";
        default:
            return location;
    }
}

/**
 * Los avisos de una empresa. El 404 de su portal se propaga: el paginador sigue listando aunque la empresa lo haya
 * apagado. De los demás se lee el detalle de los que le pueden servir a alguien, primero los del perfil y los más
 * nuevos; los que no se leen (viejos, de otra cosa, por el tope o porque fallaron) igual cuentan como publicados.
 * Un 403 o un 429 corta los pedidos (no se insiste) y el tiempo también: se devuelve lo leído con `warning`. Si algo
 * falló y no quedó ninguna oferta, es un error.
 */
export async function fetchHiringRoom(board: string, request: HiringRoomRequest): Promise<HiringRoomListing> {
    const company = board.toLowerCase();
    if (!isHiringRoomCompany(company)) throw new Error("No es el nombre de una empresa en HiringRoom");
    request.signal?.throwIfAborted();
    const searchTimeLeft = (request.end ?? Infinity) - Date.now();
    if (searchTimeLeft <= 0) throw noTimeError(true);
    const bySearch = searchTimeLeft <= COMPANY_BUDGET_MS;

    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(noTimeError(bySearch)), Math.min(COMPANY_BUDGET_MS, searchTimeLeft));
    try {
        return await readCompany(company, request, timeout.signal, bySearch);
    } finally {
        clearTimeout(timer);
    }
}

async function readCompany(company: string, request: HiringRoomRequest, timeout: AbortSignal, bySearch: boolean): Promise<HiringRoomListing> {
    const baseUrl = `https://${company}.hiringroom.com/jobs`;
    const abort = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    const aborted = new Promise<never>((_, reject) => abort.addEventListener("abort", () => reject(abort.reason), { once: true }));
    // Puede cortarse cuando nadie la espera
    aborted.catch(() => undefined);
    /** Un pedido, si todavía se puede. Al cortarse no se lo espera más: puede estar en la fila de los que van a este sitio. */
    const ask = async <T>(send: () => Promise<T>): Promise<T> => {
        abort.throwIfAborted();
        return Promise.race([send(), aborted]);
    };

    await ask(() => request.get(baseUrl, abort));
    const { cards, complete, failure } = await listCards((page) =>
        ask(() => request.post(`${baseUrl}/getVacanciesForPortal/${page}`, { selectedPage: String(page), typePortal: "external" }, abort))
    );

    let blocked: unknown;
    let cut = false;
    const errors: unknown[] = [];
    const noteFailure = (error: unknown) => {
        const status = statusOf(error);
        if (status === 403 || status === 429) blocked = error;
        else if (timeout.aborted) cut = true;
        // Un 404 es una respuesta: el aviso ya no está
        else if (status !== 404) errors.push(error);
    };
    if (failure) noteFailure(failure);
    const listFailed = errors.length > 0;

    const age = (card: HiringRoomCard) => card.ageDays ?? Infinity;
    const recent = cards
        .filter((card) => card.ageDays === null || card.ageDays <= MAX_AGE_DAYS)
        .sort((a, b) => (age(a) === age(b) ? 0 : age(a) - age(b)));
    const interests = await Promise.all(recent.map((card) => request.titleInterest?.(card.title) ?? "MINE"));
    const recentOf = (interest: TitleInterest) => recent.filter((_, index) => interests[index] === interest);
    const wanted = [...recentOf("MINE"), ...recentOf("OTHERS")].slice(0, MAX_DETAILS);

    const names = new Map<string, string>();
    const read = await mapLimit(wanted, CONCURRENCY, async (card): Promise<SourceJob | null> => {
        if (blocked) return null;
        const url = `${baseUrl}/get_vacancy/${card.id}`;
        try {
            const html = await ask(() => request.get(url, abort));
            const description = parseHiringRoomVacancy(html);
            if (description === null) throw unexpected();
            const name = parseHiringRoomCompany(html, card.title);
            if (name) names.set(card.id, name);
            if (!description.text) return null;
            const seniorityHint = SENIORITY.get(plain(card.seniority ?? ""));
            return {
                source: "hiringroom",
                externalId: `${company}:${card.id}`,
                title: card.title,
                company,
                url,
                // Postular pide la cuenta del usuario: no hay formulario aparte
                applyUrl: null,
                description: withCardFindings(description, card),
                // La antigüedad es aproximada y publishedAt se muestra como exacta: queda sin fecha
                location: placeOf(card),
                ...(seniorityHint && { seniorityHint }),
            };
        } catch (error) {
            noteFailure(error);
            return null;
        }
    });
    request.signal?.throwIfAborted();
    const found = read.flatMap((job) => job ?? []);
    // El mismo nombre para todos: el tope por empresa y las empresas a evitar comparan por nombre. Sale del primero de la
    // lista que lo diga, no del que haya contestado antes
    const titled = cards.find((card) => names.has(card.id));
    const companyName =
        (titled && names.get(titled.id)) ?? (found.length ? await request.directoryName?.(company).catch(() => null) : null) ?? company;
    const jobs = found.map((job) => ({ ...job, company: companyName }));

    // Sin nada leído, que se vea como un error y no como una empresa sin ofertas
    if (!jobs.length) {
        if (blocked) throw blocked;
        if (errors.length) throw errors[0];
        if (cut) throw noTimeError(bySearch);
    }

    const unread = errors.length - (listFailed ? 1 : 0);
    const problems = [
        blocked ? `el sitio respondió ${statusOf(blocked)} y no se pidió más` : null,
        cut ? "no alcanzó el tiempo para leer todo" : null,
        listFailed ? "no se pudo leer entera la lista de avisos" : null,
        unread ? `no se ${unread === 1 ? "pudo leer 1 aviso" : `pudieron leer ${unread} avisos`}` : null,
    ].filter(Boolean);

    return {
        jobs,
        openIds: complete ? cards.map((card) => `${company}:${card.id}`) : null,
        ...(problems.length && { warning: problems.join("; "), outOfTime: cut && bySearch && !blocked }),
    };
}
