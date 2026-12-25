/**
 * Bumeran y ZonaJobs comparten las mismas ofertas (son de la misma empresa): es una sola fuente. No publican una
 * API: se usa la de búsqueda de su propio sitio, que responde 403 si el pedido no trae su Referer. Una página de
 * resultados por puesto y el detalle de las recientes, de a un pedido por segundo. Las ofertas se postulan con la
 * cuenta del usuario (UNSUPPORTED).
 * Las reglas del sitio salen de freehire (MIT, ver THIRD_PARTY_NOTICES.md). Los parsers son puros.
 */

import { companyKey } from "./company";
import { stripNul } from "./html";
import { guardCard, guardPosting, visibleText, withCardFindings, type GuardedText, type GuardFinding } from "./postingGuard";
import type { SourceJob } from "./sources";
import { sourceEnd } from "./sourceTime";

const BASE_URL = "https://www.bumeran.com.ar";
const LIST_URL = `${BASE_URL}/api/avisos/searchV2?pageSize=100&page=0&sort=RECIENTES`;
const DETAIL_URL = `${BASE_URL}/api/candidates/fichaAvisoNormalizada/`;
const HEADERS = { "x-site-id": "BMAR", Referer: `${BASE_URL}/empleos.html` };

/** Puestos que se buscan como mucho: con 40 detalles, es lo que entra en el tiempo de la fuente. */
const MAX_QUERIES = 6;
export const BUMERAN_MAX_DETAILS = 40;
/** Avisos más viejos que esto ya los vio el usuario o ya están cubiertos (como en Computrabajo). */
const MAX_AGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Con este ritmo, las 6 listas y los 40 detalles entran en el tiempo de la fuente (ver ./sourceTime.ts). */
const REQUEST_INTERVAL_MS = 1000;
/** Lo que se deja para que responda el último pedido: después de esto no sale ninguno más. */
const LAST_REQUEST_MS = 5_000;
/** Los montos menores son relleno para pasar el formulario (1, 11111, 99999). */
const MIN_SALARY_ARS = 100_000;
/** Lo que pueden diferir en la hora de publicación las dos copias de un aviso, una en cada sitio. */
const TWIN_WINDOW_MS = 60_000;
/** Cada sitio numera por su lado, y el largo del id dice de cuál es. */
const BUMERAN_ID_LENGTH = 10;
const ZONAJOBS_ID_LENGTH = 7;
/** Tope de lo que se mira de un campo corto del aviso antes de pasarle una expresión regular. */
const MAX_FIELD = 500;

/** Cómo se busca cada puesto: acá los avisos se publican en castellano. Un rol desconocido usa su nombre. */
const QUERIES: Record<string, string[]> = {
    "Full Stack Developer": ["full stack"],
    "Frontend Developer": ["frontend"],
    "Backend Developer": ["backend"],
    "Software Developer": ["desarrollador", "programador"],
    "Web Developer": ["desarrollador web"],
    "Mobile Developer": ["desarrollador mobile"],
    "AI/ML Engineer": ["inteligencia artificial"],
};

/** Todas las búsquedas de los puestos, siempre en el mismo orden: los de la base vienen sin orden fijo. */
const allQueries = (terms: string[]): string[] =>
    Array.from(
        new Set(
            [...terms]
                .sort((a, b) => a.localeCompare(b, "es"))
                .flatMap((term) => (Object.hasOwn(QUERIES, term) ? QUERIES[term] : [term]))
        )
    );

export const bumeranQueries = (terms: string[]): string[] => allQueries(terms).slice(0, MAX_QUERIES);

export interface BumeranCard {
    id: string;
    title: string;
    /** null si el aviso oculta la empresa. */
    company: string | null;
    location: string | null;
    /** "Presencial" es el valor por defecto del formulario y lo trae hasta un aviso "(Remoto)": solo es una pista. */
    workMode: "Remoto" | "Híbrido" | "Presencial" | null;
    publishedAt: string | null;
    /** Una orden escrita con caracteres invisibles en la tarjeta: ya no está en los demás campos. */
    findings?: GuardFinding[];
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const line = (value: unknown): string =>
    typeof value === "string" ? visibleText(stripNul(value.slice(0, MAX_FIELD))).replace(/\s+/g, " ").trim() : "";

/** Formas societarias: "Empresa Distribuidora Sur S.A." es un nombre, "Empresa Alimenticia" no. */
const LEGAL_FORMS = [" s.a.", " s.a", " sa", " s.r.l.", " srl", " sas", " s.a.s."];

/** Un aviso confidencial, o con una descripción donde va el nombre ("Importante Empresa de Retail", "Consultora"). */
function isHiddenEmployer(name: string, confidential: boolean): boolean {
    const value = name.toLowerCase();
    if (confidential || ["", "confidencial", "consultora", "empresa"].includes(value)) return true;
    if (value.startsWith("importante empresa") || value.startsWith("reconocida empresa")) return true;
    return value.startsWith("empresa ") && !LEGAL_FORMS.some((form) => value.endsWith(form));
}

/** "27-10-2026 20:02:10", hora de Argentina (UTC-3, sin horario de verano), a ISO; null si no se entiende. */
function publishedAtOf(value: unknown): string | null {
    const match = line(value).match(/^(\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$/);
    if (!match) return null;
    const [, day, month, year, hour, minute, second] = match.map(Number);
    const date = new Date(Date.UTC(year, month - 1, day, hour + 3, minute, second));
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function workModeOf(value: unknown): BumeranCard["workMode"] {
    const mode = line(value).toLowerCase();
    if (mode === "remoto") return "Remoto";
    if (mode === "presencial") return "Presencial";
    return mode === "híbrido" || mode === "hibrido" ? "Híbrido" : null;
}

/** La página de resultados. Sin `content` la respuesta no es la que se espera: es un error, no una lista vacía. */
export function parseBumeranList(data: unknown): BumeranCard[] {
    if (!isObject(data) || !Array.isArray(data.content)) throw new Error("Respuesta inesperada de Bumeran");
    return data.content.filter(isObject).flatMap((item) => {
        const id = item.id;
        const title = line(item.titulo);
        // El id va en la dirección del detalle: solo un número entero
        if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || !title) return [];
        const company = line(item.empresa);
        const findings = guardCard([item.titulo, item.empresa, item.localizacion].map((value) => (typeof value === "string" ? value.slice(0, MAX_FIELD) : "")).join("\n"));
        return [
            {
                id: String(id),
                title,
                company: isHiddenEmployer(company, item.confidencial === true) ? null : company,
                location: line(item.localizacion) || null,
                workMode: workModeOf(item.modalidadTrabajo),
                publishedAt: publishedAtOf(item.fechaHoraPublicacion),
                ...(findings.length && { findings }),
            },
        ];
    });
}

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/**
 * El mismo aviso sale en los dos sitios con un id en cada uno y segundos de diferencia: queda el de Bumeran. Se
 * juntan de a pares y solo entre sitios distintos, así dos vacantes iguales de un mismo sitio siguen siendo dos.
 */
function withoutTwins(cards: BumeranCard[]): BumeranCard[] {
    const sameAd = ({ title, company, location }: BumeranCard) =>
        JSON.stringify([title, company && companyKey(company), location ?? ""].map((part) => part && plain(part).replace(/\s+/g, " ")));
    const originals = new Map<string, BumeranCard[]>();
    for (const card of cards) {
        if (card.id.length !== BUMERAN_ID_LENGTH) continue;
        const key = sameAd(card);
        originals.set(key, [...(originals.get(key) ?? []), card]);
    }
    return cards.filter((card) => {
        if (card.id.length !== ZONAJOBS_ID_LENGTH) return true;
        const list = originals.get(sameAd(card)) ?? [];
        const twin = list.findIndex(
            (other) => Math.abs(Date.parse(other.publishedAt!) - Date.parse(card.publishedAt!)) <= TWIN_WINDOW_MS
        );
        if (twin === -1) return true;
        list.splice(twin, 1);
        return false;
    });
}

/** El sueldo bruto mensual en pesos, si los dos extremos son un monto de verdad. */
function salaryOf(requirements: unknown): { min: number; max: number } | undefined {
    const salary = isObject(requirements) && isObject(requirements.salario) ? requirements.salario : null;
    if (!salary || !isObject(salary.frecuenciaPago) || line(salary.frecuenciaPago.nombre).toLowerCase() !== "por mes") return undefined;
    const { salarioMinimo: min, salarioMaximo: max } = salary;
    if (typeof min !== "number" || typeof max !== "number" || min < MIN_SALARY_ARS || max < min) return undefined;
    return { min, max };
}

/** El lugar del detalle, con su país: el de la lista no lo dice. Sin país en el aviso no se agrega ninguno. */
function placeOf(value: unknown): string | undefined {
    if (!isObject(value)) return undefined;
    const place = line(value.detalle);
    const country = line(value.paisDetalle);
    if (!country || plain(place).includes(plain(country))) return place || undefined;
    return place ? `${place}, ${country}` : country;
}

interface BumeranDetail {
    description: GuardedText;
    closed: boolean;
    location?: string;
    /** El aviso oculta la empresa, aunque la lista no lo haya dicho. */
    confidential?: boolean;
    salaryArs?: { min: number; max: number };
}

/** El detalle de un aviso: su texto y si ya no está activo. null si la respuesta no trae un aviso que sirva. */
export function parseBumeranDetail(data: unknown): BumeranDetail | null {
    const posting = isObject(data) && isObject(data.aviso) ? data.aviso : null;
    if (!posting) return null;
    const state = line(posting.estado).toLowerCase();
    const closed = !!state && state !== "activo";
    const description = guardPosting(typeof posting.descripcion === "string" ? posting.descripcion : "", "html");
    if (!description.text && !closed) return null;
    const salaryArs = salaryOf(posting.requisitos);
    const location = placeOf(posting.localizacion);
    const confidential = isObject(posting.empresa) && posting.empresa.confidencial === true;
    return { description, closed, ...(location && { location }), ...(confidential && { confidential }), ...(salaryArs && { salaryArs }) };
}

const slugify = (text: string) =>
    text
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

/** La página pública del aviso, armada como la arma el sitio; lo que la identifica es el id del final. */
export function bumeranPostingUrl(id: string, title: string, company: string | null): string {
    const slug = slugify(`${title} ${company ?? ""}`.slice(0, MAX_FIELD));
    return `${BASE_URL}/empleos/${slug ? `${slug}-` : ""}${id}.html`;
}

/** Espera el turno del próximo pedido; false si le tocaría después de `startBy` (y entonces no reserva nada). */
export type Pacer = (startBy: number) => Promise<boolean>;

export function createPacer(intervalMs: number): Pacer {
    let next = 0;
    return async (startBy) => {
        const now = Date.now();
        const at = Math.max(now, next);
        if (at > startBy) return false;
        next = at + intervalMs;
        if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
        return true;
    };
}

// El ritmo es del proceso, no de cada búsqueda: los perfiles que corren a la vez no lo multiplican
const sitePacer = createPacer(REQUEST_INTERVAL_MS);

export interface BumeranRequest {
    post(url: string, body: { json: unknown }, headers: Record<string, string>, abort: AbortSignal): Promise<unknown>;
    get(url: string, headers: Record<string, string>, abort: AbortSignal): Promise<unknown>;
    /** Si un título es de los puestos buscados: se mira antes de pedir el detalle. */
    wantsTitle(title: string): boolean | Promise<boolean>;
    /** La búsqueda que pide: cortada, no sale ningún pedido más. */
    signal?: AbortSignal;
    /** Cuándo se le corta el tiempo a la búsqueda (ms desde 1970), si tiene un tope. */
    deadline?: number;
    pace?: Pacer;
    now?: () => Date;
    /** Se llama si lo devuelto no es todo lo que había para leer; `outOfTime` si fue solo por falta de tiempo. */
    warn?(message: string, outOfTime: boolean): void;
}

const NO_TIME = "No alcanzó el tiempo para consultar Bumeran";
/** Marcado para que no se le dé a otra búsqueda, con más tiempo, como la respuesta del sitio. */
const noTimeError = () => Object.assign(new Error(NO_TIME), { outOfTime: true });

const statusOf = (error: unknown) => (isObject(error) || error instanceof Error ? (error as { status?: unknown }).status : undefined);

/** La descripción con el sueldo publicado al final: como en Computrabajo, los pesos quedan en el texto del aviso. */
function describe(description: GuardedText, salary: { min: number; max: number } | undefined): GuardedText {
    if (!salary) return description;
    const amount = (value: number) => `$ ${value.toLocaleString("es-AR")}`;
    const range = salary.min === salary.max ? amount(salary.min) : `${amount(salary.min)} a ${amount(salary.max)}`;
    return { ...description, text: `${description.text}\n\nSueldo publicado: ${range} por mes` };
}

function locationOf({ workMode, location }: Pick<BumeranCard, "workMode" | "location">): string | null {
    if (workMode === "Remoto") return "Remoto";
    if (workMode === "Híbrido") return location ? `Híbrido · ${location}` : "Híbrido";
    return location;
}

/**
 * Ofertas recientes de Bumeran y ZonaJobs para los puestos buscados. Un 403 o un 429 corta los pedidos (no se
 * insiste) y el tiempo también: se devuelve lo leído y se avisa con `warn`. Es un error solo si no se leyó nada.
 */
export async function fetchBumeran(terms: string[], request: BumeranRequest): Promise<SourceJob[]> {
    const now = request.now?.() ?? new Date();
    const pace = request.pace ?? sitePacer;
    const end = sourceEnd(Date.now(), request.deadline);
    const startBy = end - LAST_REQUEST_MS;
    // Las listas largan en la primera mitad: lo que queda es para los detalles, aunque haya otras búsquedas a la vez
    const listStartBy = Date.now() + (startBy - Date.now()) / 2;
    let blocked: unknown;
    let cut = false;
    const errors: unknown[] = [];

    /**
     * Larga cada pedido cuando le toca, sin esperar la respuesta del anterior; para si el portal frenó o no hay tiempo.
     * Devuelve cuántos salieron.
     */
    async function sendPaced<T>(items: T[], until: number, send: (item: T, abort: AbortSignal) => Promise<void>): Promise<number> {
        const pending: Promise<void>[] = [];
        for (const item of items) {
            if (blocked) break;
            if (!(await pace(until))) {
                cut = true;
                break;
            }
            request.signal?.throwIfAborted();
            // Puede haber llegado el rechazo mientras se esperaba el turno
            if (blocked) break;
            const timeout = AbortSignal.timeout(Math.max(1, end - Date.now()));
            const abort = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
            pending.push(
                send(item, abort).catch((error: unknown) => {
                    const status = statusOf(error);
                    if (status === 403 || status === 429) blocked = error;
                    // Se cortó porque se acabó el tiempo de la fuente, no porque el sitio haya fallado
                    else if (timeout.aborted) cut = true;
                    // Un 404 en un detalle es un aviso que ya no está
                    else if (status !== 404) errors.push(error);
                })
            );
        }
        await Promise.all(pending);
        request.signal?.throwIfAborted();
        return pending.length;
    }

    const pages: BumeranCard[][] = [];
    const every = allQueries(terms);
    const queries = every.slice(0, MAX_QUERIES);
    await sendPaced(queries, listStartBy, async (query, abort) => {
        const body = { json: { filtros: [], query, internacional: false } };
        pages.push(parseBumeranList(await request.post(LIST_URL, body, HEADERS, abort)));
    });
    if (blocked && !pages.length) throw blocked;
    if (!pages.length && queries.length) throw errors[0] ?? noTimeError();

    // Se mira cada título acá: no se puede dar por hecho que el sitio filtró por el término
    const byId = new Map(pages.flat().map((card) => [card.id, card]));
    // Las gemelas se juntan antes del tope: si no, gastan detalles
    const recent = withoutTwins(
        Array.from(byId.values()).filter(
            (card) => card.publishedAt !== null && Math.floor((now.getTime() - Date.parse(card.publishedAt)) / DAY_MS) <= MAX_AGE_DAYS
        )
    );
    const wanted = await Promise.all(recent.map((card) => request.wantsTitle(card.title)));
    const candidates = recent
        .filter((_, index) => wanted[index])
        .sort((a, b) => b.publishedAt!.localeCompare(a.publishedAt!))
        .slice(0, BUMERAN_MAX_DETAILS);

    errors.length = 0;
    const details = new Map<string, BumeranDetail>();
    let answered = 0;
    const requested = await sendPaced(candidates, startBy, async (card, abort) => {
        const detail = await request.get(`${DETAIL_URL}${card.id}`, HEADERS, abort).catch((error: unknown) => {
            if (statusOf(error) === 404) answered++;
            throw error;
        });
        const parsed = parseBumeranDetail(detail);
        if (!parsed) throw new Error("Respuesta inesperada de Bumeran en el detalle de un aviso");
        answered++;
        details.set(card.id, parsed);
    });
    const jobs = candidates.flatMap((card) => {
        const detail = details.get(card.id);
        if (!detail || detail.closed) return [];
        const company = detail.confidential ? null : card.company;
        return [
            {
                source: "bumeran",
                externalId: card.id,
                title: card.title,
                company,
                url: bumeranPostingUrl(card.id, card.title, company),
                // Postular pide la cuenta del usuario: no hay formulario aparte
                applyUrl: null,
                description: withCardFindings(describe(detail.description, detail.salaryArs), card),
                location: locationOf({ workMode: card.workMode, location: detail.location ?? card.location }),
                publishedAt: card.publishedAt!,
                ...(card.workMode === "Presencial" && { workModeHint: "ONSITE" as const }),
            },
        ];
    });

    // Sin nada leído, que se vea como un error y no como "no hay ofertas"
    if (!jobs.length) {
        if (blocked) throw blocked;
        // Si no respondió ni uno, algo está roto: eso se informa aunque además se haya acabado el tiempo
        if (!answered && errors.length) throw errors[0];
        if (cut && candidates.length && (!requested || !answered)) throw noTimeError();
    }

    const left = every.slice(MAX_QUERIES);
    const problems = [
        blocked ? `el sitio respondió ${statusOf(blocked)} y no se pidió más` : null,
        cut ? "no alcanzó el tiempo para leer todo" : null,
        // Sin paréntesis al final: las estadísticas se los sacan al mensaje
        left.length ? `no se buscó ${left.join(", ")}: como mucho ${MAX_QUERIES} búsquedas` : null,
    ].filter(Boolean);
    if (problems.length) request.warn?.(problems.join("; "), cut && !blocked);

    return jobs;
}
