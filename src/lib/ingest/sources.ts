/**
 * Fuentes de ofertas con API pública. Cada una convierte su respuesta a `IngestedJob`.
 * Los parsers son puros (se testean con respuestas reales); `fetchSource` hace los pedidos.
 * Se usan las APIs abiertas que los portales ofrecen para esto. Las excepciones: Computrabajo, que no tiene API y
 * del que se leen sus páginas públicas de resultados, pocas por búsqueda (ver ./computrabajo.ts), y dos de los que se
 * usa lo que consulta su propio sitio, que no es una API publicada: Bumeran y ZonaJobs (ver ./bumeran.ts) y
 * HiringRoom (ver ./ats/hiringroom.ts).
 */

import type { Seniority } from "@/lib/positions/rules";
import type { WorkMode } from "./eligibility";
import { LIMITS } from "@/lib/validation";
import { fetchHiringRoom, isHiringRoomCompany, type HiringRoomRequest } from "./ats/hiringroom";
import { fetchBumeran, type BumeranRequest } from "./bumeran";
import { fetchComputrabajo } from "./computrabajo";
import { stripNul } from "./html";
import { mapLimit } from "./mapLimit";
import { guardField, guardPosting, guardSections, visibleText, type GuardFinding, type GuardedText, type PostingFormat } from "./postingGuard";

export interface IngestedJob {
    source: string;
    externalId: string;
    title: string;
    company: string | null;
    /** Publicación de la oferta. */
    url: string;
    /** Formulario de postulación, si el portal lo da aparte. */
    applyUrl: string | null;
    description: string;
    location: string | null;
    /** Sueldo mínimo publicado, en USD por mes; sin valor si no se publica o está en otra moneda. */
    salaryUsdMonthly?: number;
    /** Máximo del rango publicado, en USD por mes. */
    salaryMaxUsdMonthly?: number;
    /** Cuándo se publicó (ISO), si el portal lo dice. */
    publishedAt?: string;
    /** Nivel que informa el portal, para cuando el título no lo dice. */
    seniorityHint?: Seniority | null;
    /** Modalidad que informa el portal sin ser confiable (hoy, solo Bumeran): cuenta solo si el aviso no la dice. */
    workModeHint?: WorkMode | null;
    /** Lo que encontró el filtro de texto (./postingGuard.ts); sin valor si no encontró nada. */
    findings?: GuardFinding[];
}

/**
 * Una oferta como la arma cada fuente, antes de job(). La descripción es la que devuelve el filtro de texto, no un
 * string: una fuente que se lo saltee no compila.
 */
export type SourceJob = Omit<IngestedJob, "description" | "findings"> & { description: GuardedText };

/** Portales que agregan ofertas de muchas empresas: se consultan una vez por búsqueda. */
export const AGGREGATOR_SOURCES = ["remotive", "remoteok", "himalayas", "getonbrd", "jobicy", "computrabajo", "bumeran"] as const;
/** Portales que se consultan por cada puesto deseado, no una sola vez para todos. */
export const SEARCH_BY_TERM_SOURCES = new Set<string>(["himalayas", "getonbrd", "computrabajo", "bumeran"]);
/** ATS de empresas: se consultan por cada empresa que siga el usuario ("greenhouse:stripe"). */
export const ATS_SOURCES = ["greenhouse", "lever", "ashby", "workable", "smartrecruiters", "hiringroom"] as const;

export type AggregatorSource = typeof AGGREGATOR_SOURCES[number];
export type AtsSource = typeof ATS_SOURCES[number];

export const SOURCE_LABELS: Record<AggregatorSource | AtsSource, string> = {
    remotive: "Remotive (remoto)",
    remoteok: "Remote OK (remoto)",
    himalayas: "Himalayas (remoto)",
    getonbrd: "Get on Board (LatAm)",
    jobicy: "Jobicy (remoto, LatAm)",
    computrabajo: "Computrabajo (Argentina)",
    bumeran: "Bumeran y ZonaJobs",
    greenhouse: "Greenhouse",
    lever: "Lever",
    ashby: "Ashby",
    workable: "Workable",
    smartrecruiters: "SmartRecruiters",
    hiringroom: "HiringRoom",
};

export { htmlToText } from "./html";
export { mapLimit } from "./mapLimit";

type Json = Record<string, unknown>;

// Sin caracteres nulos: la base no los guarda y la oferta entera fallaría al crearse
const str = (value: unknown): string | null => {
    if (typeof value !== "string") return null;
    const clean = stripNul(value).trim();
    return clean || null;
};
const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
/**
 * Un link absoluto http(s), sin espacios y que entra en lo que guarda una postulación: lo único que se puede abrir
 * y guardar como link. Uno más largo no se recorta (sería otro link): se descarta.
 */
const isWebUrl = (value: string | null): value is string =>
    !!value && value.length <= LIMITS.link && /^https?:\/\/[^\s/?#]+[^\s]*$/i.test(value);
/** Un campo de un renglón, sin caracteres invisibles y recortado; null si no queda nada. */
const shortField = (value: unknown, max: number): string | null => visibleText(str(value) ?? "").trim().slice(0, max) || null;
/** La ubicación no tiene tope propio en las postulaciones: se usa uno del tamaño del de la empresa. */
const MAX_LOCATION = 200;

/** La descripción que manda una fuente, ya filtrada; null si no mandó un texto. */
const guarded = (raw: unknown, format: PostingFormat): GuardedText | null => {
    const text = str(raw);
    return text === null ? null : guardPosting(text, format);
};

/** Lo mismo con un aviso que llega en varios campos: cada uno se lee aparte, así uno mal cerrado no se come los que siguen. */
const htmlParts = (parts: unknown[]): GuardedText => guardSections(parts.map((part) => ({ raw: str(part) ?? "", format: "html" })));

/**
 * Arma la oferta solo si tiene lo mínimo para servir: id, título, link y descripción. El título, la empresa y la
 * ubicación los escribe quien publica: se limpian y se recortan acá, que es por donde pasan todas las fuentes, porque
 * se copian tal cual a las estadísticas de cada perfil que use la fuente.
 */
function job(fields: Omit<SourceJob, "externalId" | "title" | "url" | "description"> & {
    externalId: unknown;
    title: unknown;
    url: unknown;
    description: GuardedText | null;
}): IngestedJob | null {
    const externalId = fields.externalId === undefined || fields.externalId === null ? null : String(fields.externalId);
    const title = shortField(fields.title, LIMITS.title);
    const url = str(fields.url);
    if (!externalId || !title || !isWebUrl(url) || !fields.description?.text) return null;
    // Un formulario que no es un link web (relativo, "javascript:") no se guarda: se postula desde la publicación
    const applyUrl = isWebUrl(fields.applyUrl) ? fields.applyUrl : null;
    const company = shortField(fields.company, LIMITS.company);
    // Una orden para una IA puede venir también en el título o en el nombre de la empresa
    const findings = [...fields.description.findings, ...guardField(str(fields.title)), ...guardField(fields.company)];
    return {
        ...fields,
        externalId,
        title,
        company,
        url,
        applyUrl,
        description: fields.description.text,
        location: shortField(fields.location, MAX_LOCATION),
        ...(findings.length && { findings }),
    };
}

const compact = (jobs: (IngestedJob | null)[]) => jobs.filter((item): item is IngestedJob => item !== null);

// Cuánto vale un período en meses de sueldo: 160 horas, 21 días o 52/12 semanas por mes. Es una lista cerrada de
// palabras enteras: buscando pedazos, "biweekly" contaba como semanal y "holidays" como sueldo por día.
const HOUR = 160;
const DAY = 21;
const WEEK = 52 / 12;
const YEAR = 1 / 12;
const PERIOD_FACTORS: Record<string, number> = {
    hour: HOUR, hourly: HOUR, hr: HOUR,
    day: DAY, daily: DAY,
    week: WEEK, weekly: WEEK,
    // Cada dos semanas: 26 pagos por año
    biweek: WEEK / 2, biweekly: WEEK / 2, fortnight: WEEK / 2, fortnightly: WEEK / 2,
    // Dos veces por mes
    semimonth: 2, semimonthly: 2,
    // Cada dos meses. "bimonthly" queda afuera: según quién lo escriba es esto o dos veces por mes
    bimonth: 1 / 2,
    month: 1, monthly: 1,
    quarter: 1 / 3, quarterly: 1 / 3,
    year: YEAR, yearly: YEAR, annual: YEAR, annually: YEAR, annum: YEAR,
};
/** Palabras que cambian cada cuánto se paga ("every two weeks", "twice a month"): con ellas no se adivina. */
const PERIOD_MULTIPLIER = /\b(two|twice|other|half|second|\d+)\b/;

/** Meses de sueldo que representa un período ("per-year-salary", "biweekly"); sin valor si no está en la lista. */
function periodFactor(period: unknown): number | undefined {
    const text = str(period)?.toLowerCase() ?? "";
    if (PERIOD_MULTIPLIER.test(text)) return undefined;
    // "bi-week" y "semi monthly" se leen pegados, para no confundirlos con "week" y "monthly"
    const words = text.replace(/\b(bi|semi)[-\s]+/g, "$1").split(/[^a-z]+/);
    const known = words.find((word) => Object.hasOwn(PERIOD_FACTORS, word));
    return known === undefined ? undefined : PERIOD_FACTORS[known];
}

/**
 * Sueldo en USD por mes a partir del mínimo del rango (o el máximo si es lo único publicado).
 * Otras monedas o un período desconocido no se convierten: un tipo de cambio fijo quedaría viejo.
 */
export function monthlyUsd(min: unknown, max: unknown, currency: unknown, period: unknown): number | undefined {
    const amount = [min, max].map(Number).find((value) => Number.isFinite(value) && value > 0);
    if (amount === undefined || str(currency)?.toUpperCase() !== "USD") return undefined;
    const factor = periodFactor(period);
    return factor === undefined ? undefined : Math.round(amount * factor);
}

/**
 * El rango completo en USD por mes: `salaryUsdMonthly` es el mínimo y `salaryMaxUsdMonthly` el máximo publicado.
 * Si el portal solo manda el máximo ("hasta 90.000", mínimo 0), el mínimo queda sin valor: tomar el tope como
 * piso habilitaba la mudanza con un sueldo que nadie prometió.
 */
export function monthlyUsdRange(
    min: unknown,
    max: unknown,
    currency: unknown,
    period: unknown
): Pick<IngestedJob, "salaryUsdMonthly" | "salaryMaxUsdMonthly"> {
    const floor = monthlyUsd(min, undefined, currency, period);
    const ceiling = monthlyUsd(max, min, currency, period);
    return {
        salaryUsdMonthly: floor,
        salaryMaxUsdMonthly: ceiling !== undefined && (floor === undefined || ceiling >= floor) ? ceiling : undefined,
    };
}

/** Fecha de publicación en ISO a partir de lo que mande el portal: ISO, segundos o milisegundos unix. */
export function toIsoDate(value: unknown, now: Date = new Date()): string | undefined {
    let time: number;
    if (typeof value === "number") time = value < 1e12 ? value * 1000 : value;
    else if (typeof value === "string" && value.trim()) {
        const numeric = Number(value);
        time = Number.isFinite(numeric) && /^\d+$/.test(value.trim()) ? (numeric < 1e12 ? numeric * 1000 : numeric) : Date.parse(value);
    } else return undefined;
    if (!Number.isFinite(time)) return undefined;
    const date = new Date(time);
    // Una fecha futura o de hace más de dos años no es la publicación de un aviso vigente
    if (date.getTime() > now.getTime() + 24 * 60 * 60 * 1000 || now.getTime() - date.getTime() > 2 * 365 * 24 * 60 * 60 * 1000) return undefined;
    return date.toISOString();
}

/** El nivel como lo publica Himalayas ("Entry-level", "Mid-level", "Senior", "Lead", "Manager"). */
const HIMALAYAS_SENIORITY: [RegExp, Seniority][] = [
    [/intern|entry/i, "JUNIOR"],
    [/junior/i, "JUNIOR"],
    [/mid/i, "SEMI_SENIOR"],
    [/senior/i, "SENIOR"],
    [/lead|manager|director|principal|staff|head|vp|executive/i, "LEAD"],
];

function himalayasSeniority(value: unknown): Seniority | null {
    const levels = Array.isArray(value) ? value.map(str).filter((level): level is string => !!level) : [];
    for (const level of levels) {
        const match = HIMALAYAS_SENIORITY.find(([pattern]) => pattern.test(level));
        if (match) return match[1];
    }
    return null;
}

export function parseRemotive(data: unknown): IngestedJob[] {
    const jobs = isObject(data) && Array.isArray(data.jobs) ? data.jobs : [];
    return compact(
        jobs.filter(isObject).map((item) =>
            job({
                source: "remotive",
                externalId: item.id,
                title: item.title,
                company: str(item.company_name),
                url: item.url,
                applyUrl: null,
                description: guarded(item.description, "html"),
                location: str(item.candidate_required_location),
                publishedAt: toIsoDate(item.publication_date),
            })
        )
    );
}

export function parseRemoteOk(data: unknown): IngestedJob[] {
    // El primer elemento es el aviso legal de la API, no una oferta
    const jobs = Array.isArray(data) ? data.filter((item) => isObject(item) && item.position) : [];
    return compact(
        jobs.filter(isObject).map((item) =>
            job({
                source: "remoteok",
                externalId: item.id,
                title: item.position,
                company: str(item.company),
                url: item.url,
                applyUrl: str(item.apply_url),
                description: guarded(item.description, "html"),
                location: str(item.location),
                // Remote OK publica el sueldo anual en USD
                ...monthlyUsdRange(item.salary_min, item.salary_max, "USD", "year"),
                publishedAt: toIsoDate(item.date),
            })
        )
    );
}

export function parseHimalayas(data: unknown): IngestedJob[] {
    const jobs = isObject(data) && Array.isArray(data.jobs) ? data.jobs : [];
    return compact(
        jobs.filter(isObject).map((item) =>
            job({
                source: "himalayas",
                externalId: item.guid ?? item.applicationLink,
                title: item.title,
                company: str(item.companyName),
                url: item.applicationLink,
                applyUrl: null,
                description: guarded(item.description, "html"),
                location: Array.isArray(item.locationRestrictions) ? himalayasLocation(item.locationRestrictions) : null,
                ...monthlyUsdRange(item.minSalary, item.maxSalary, item.currency, item.salaryPeriod),
                // pubDate viene en segundos unix; seniority es una lista como ["Senior"]
                publishedAt: toIsoDate(item.pubDate),
                seniorityHint: himalayasSeniority(item.seniority),
            })
        )
    );
}

/**
 * Países donde se puede vivir para la oferta de Himalayas. Sin restricción es worldwide; una lista
 * larga que incluye Argentina se resume ("Argentina y 73 países más") para que se pueda leer.
 */
function himalayasLocation(restrictions: unknown[]): string {
    const countries = restrictions.map(str).filter((country): country is string => !!country);
    if (countries.length === 0) return "Worldwide";
    if (countries.length > 3 && countries.includes("Argentina")) return `Argentina y ${countries.length - 1} países más`;
    return countries.join(", ");
}

export function parseJobicy(data: unknown): IngestedJob[] {
    const jobs = isObject(data) && Array.isArray(data.jobs) ? data.jobs : [];
    return compact(
        jobs.filter(isObject).map((item) =>
            job({
                source: "jobicy",
                externalId: item.id,
                title: item.jobTitle,
                company: str(item.companyName),
                // Jobicy pide que la postulación vaya a su link original: no hay formulario aparte
                url: item.url,
                applyUrl: null,
                description: guarded(item.jobDescription, "html"),
                location: str(item.jobGeo),
                ...monthlyUsdRange(item.salaryMin, item.salaryMax, item.salaryCurrency, item.salaryPeriod),
                publishedAt: toIsoDate(item.pubDate),
            })
        )
    );
}

/** Nombres de una relación expandida de Get on Board ({ data: [{ attributes: { name } }] }). */
function relationNames(relation: unknown): string[] {
    const items = isObject(relation) && Array.isArray(relation.data) ? relation.data : [];
    return items.flatMap((item) => {
        if (!isObject(item) || !isObject(item.attributes)) return [];
        const name = str(item.attributes.name);
        const country = str(item.attributes.country);
        return name ? [country ? `${name}, ${country}` : name] : [];
    });
}

/** El nivel de Get on Board ("No experience", "Junior", "Semi Senior", "Senior", "Expert"). Solo llega si se pide en `expand`. */
const GET_ON_BOARD_SENIORITY: [RegExp, Seniority][] = [
    [/no experience|sin experiencia/i, "TRAINEE"],
    [/semi/i, "SEMI_SENIOR"],
    [/junior/i, "JUNIOR"],
    [/senior|expert/i, "SENIOR"],
];

function getOnBoardSeniority(relation: unknown): Seniority | null {
    const level = isObject(relation) && isObject(relation.data) && isObject(relation.data.attributes) ? str(relation.data.attributes.name) : null;
    if (!level) return null;
    return GET_ON_BOARD_SENIORITY.find(([pattern]) => pattern.test(level))?.[1] ?? null;
}

/**
 * Ubicación legible a partir de la modalidad de Get on Board: "Remoto", "Remoto desde South America",
 * "Híbrido · Santiago, Chile" o "Presencial · Argentina". Así los filtros saben dónde hay que estar.
 */
function getOnBoardLocation(attributes: Json): string | null {
    const countries = Array.isArray(attributes.countries)
        ? attributes.countries.map(str).filter((country): country is string => !!country && country !== "Remote")
        : [];
    const cities = relationNames(attributes.location_cities);
    const where = (cities.length ? cities : countries).join(", ");

    switch (attributes.remote_modality) {
        case "fully_remote":
            return "Remoto";
        case "remote_local": {
            const allowed = [...relationNames(attributes.location_regions), ...relationNames(attributes.location_tenants)];
            return allowed.length ? `Remoto desde ${allowed.join(", ")}` : "Remoto";
        }
        case "hybrid":
            return where ? `Híbrido · ${where}` : "Híbrido";
        case "no_remote":
            return where ? `Presencial · ${where}` : "Presencial";
        default:
            return attributes.remote ? "Remoto" : where || null;
    }
}

export function parseGetOnBoard(data: unknown): IngestedJob[] {
    const jobs = isObject(data) && Array.isArray(data.data) ? data.data : [];
    return compact(
        jobs.filter(isObject).map((item) => {
            const attributes = isObject(item.attributes) ? item.attributes : {};
            const companyData = isObject(attributes.company) && isObject(attributes.company.data) ? attributes.company.data : {};
            const company = isObject(companyData.attributes) ? str(companyData.attributes.name) : null;
            const links = isObject(item.links) ? item.links : {};
            return job({
                source: "getonbrd",
                externalId: item.id,
                title: attributes.title,
                company,
                url: links.public_url,
                applyUrl: null,
                description: htmlParts([attributes.description, attributes.functions, attributes.desirable]),
                location: getOnBoardLocation(attributes),
                // Get on Board publica el rango en USD por mes y la fecha en segundos unix
                ...monthlyUsdRange(attributes.min_salary, attributes.max_salary, "USD", "month"),
                publishedAt: toIsoDate(attributes.published_at),
                seniorityHint: getOnBoardSeniority(attributes.seniority),
            });
        })
    );
}

export function parseGreenhouse(data: unknown, board: string): IngestedJob[] {
    const jobs = isObject(data) && Array.isArray(data.jobs) ? data.jobs : [];
    return compact(
        jobs.filter(isObject).map((item) =>
            job({
                source: "greenhouse",
                externalId: atsId(board, item.id),
                title: item.title,
                company: str(item.company_name) ?? board,
                url: item.absolute_url,
                applyUrl: null,
                description: guarded(item.content, "html"),
                location: isObject(item.location) ? str(item.location.name) : null,
                publishedAt: toIsoDate(item.first_published ?? item.updated_at),
            })
        )
    );
}

export function parseLever(data: unknown, board: string): IngestedJob[] {
    const jobs = Array.isArray(data) ? data : [];
    return compact(
        jobs.filter(isObject).map((item) => {
            const lists = Array.isArray(item.lists)
                ? item.lists.filter(isObject).map((list) => ({ heading: str(list.text), raw: str(list.content) ?? "", format: "html" as const }))
                : [];
            const description = guardSections([{ raw: str(item.descriptionPlain) ?? "", format: "text" }, ...lists]);
            return job({
                source: "lever",
                externalId: atsId(board, item.id),
                title: item.text,
                company: leverAccount(board),
                url: item.hostedUrl,
                applyUrl: str(item.applyUrl),
                description,
                location: isObject(item.categories) ? str(item.categories.location) : null,
                ...(isObject(item.salaryRange)
                    ? monthlyUsdRange(item.salaryRange.min, item.salaryRange.max, item.salaryRange.currency, item.salaryRange.interval)
                    : {}),
                // Lever manda createdAt en milisegundos
                publishedAt: toIsoDate(item.createdAt),
            });
        })
    );
}

export function parseAshby(data: unknown, board: string): IngestedJob[] {
    const jobs = isObject(data) && Array.isArray(data.jobs) ? data.jobs : [];
    return compact(
        jobs.filter(isObject).map((item) =>
            job({
                source: "ashby",
                externalId: atsId(board, item.id),
                title: item.title,
                company: board,
                url: item.jobUrl,
                applyUrl: str(item.applyUrl),
                description: guarded(item.descriptionPlain, "text") ?? guarded(item.descriptionHtml, "html"),
                location: str(item.location),
                publishedAt: toIsoDate(item.publishedAt),
            })
        )
    );
}

/** Workable: "Remoto desde Colombia, Argentina" si es remota; si no, la ciudad y el país. */
function workableLocation(item: Json): string | null {
    const countries = Array.isArray(item.locations)
        ? Array.from(new Set(item.locations.filter(isObject).map((location) => str(location.country)).filter((country) => !!country)))
        : [];
    const where = countries.length ? countries.join(", ") : [str(item.city), str(item.country)].filter(Boolean).join(", ");
    if (item.telecommuting) return where ? `Remoto desde ${where}` : "Remoto";
    return where || null;
}

export function parseWorkable(data: unknown, board: string): IngestedJob[] {
    const jobs = isObject(data) && Array.isArray(data.jobs) ? data.jobs : [];
    const company = isObject(data) ? str(data.name) : null;
    return compact(
        jobs.filter(isObject).map((item) =>
            job({
                source: "workable",
                externalId: item.shortcode === undefined ? undefined : atsId(board, item.shortcode),
                title: item.title,
                company: company ?? board,
                url: item.url,
                applyUrl: str(item.application_url),
                description: guarded(item.description, "html"),
                location: workableLocation(item),
                publishedAt: toIsoDate(item.published ?? item.created_at),
            })
        )
    );
}

/** SmartRecruiters: la modalidad viene en banderas (remote, hybrid) junto a la ubicación completa. */
function smartRecruitersLocation(location: Json): string | null {
    const where = str(location.fullLocation) ?? ([str(location.city), str(location.country)?.toUpperCase()].filter(Boolean).join(", ") || null);
    if (location.remote) return where ? `Remoto desde ${where}` : "Remoto";
    if (location.hybrid) return where ? `Híbrido · ${where}` : "Híbrido";
    return where ? `Presencial · ${where}` : null;
}

/** Una publicación de SmartRecruiters con su detalle (la lista no trae la descripción). */
export function parseSmartRecruitersPosting(data: unknown, board: string): IngestedJob | null {
    if (!isObject(data)) return null;
    const sections = isObject(data.jobAd) && isObject(data.jobAd.sections) ? data.jobAd.sections : {};
    // La descripción de la empresa queda afuera: no son requisitos y ensucia el match
    const parts = ["jobDescription", "qualifications", "additionalInformation"].map((key) => (isObject(sections[key]) ? sections[key].text : null));
    return job({
        source: "smartrecruiters",
        externalId: data.id === undefined ? undefined : atsId(board, data.id),
        title: data.name,
        company: isObject(data.company) ? str(data.company.name) ?? board : board,
        url: data.postingUrl,
        applyUrl: str(data.applyUrl),
        description: htmlParts(parts),
        location: isObject(data.location) ? smartRecruitersLocation(data.location) : null,
        publishedAt: toIsoDate(data.releasedDate),
    });
}

export interface AtsBoard {
    source: AtsSource;
    board: string; // como lo escribió el usuario o el directorio: es lo que se le pide a la API (sin el "@eu")
    key: string; // `${source}:${board.toLowerCase()}`: identidad para comparar y guardar
}

/**
 * Marca de las empresas que Lever aloja en Europa ("lever:acme@eu"): decide a qué host se le pide. Es parte de la
 * identidad (acme y acme@eu son empresas distintas), pero no del nombre de la empresa.
 */
const LEVER_EU = /@eu$/i;
const leverAccount = (board: string) => board.replace(LEVER_EU, "");

/** "Ashby:DeepL" → { source: "ashby", board: "DeepL", key: "ashby:deepl" }; null si no es válido. */
export function parseAtsBoard(value: string): AtsBoard | null {
    const match = value.trim().match(/^(greenhouse|lever|ashby|workable|smartrecruiters|hiringroom):([a-z0-9][a-z0-9._-]{0,99})(@eu)?$/i);
    if (!match) return null;
    const source = match[1].toLowerCase() as AtsSource;
    if (match[3] && source !== "lever") return null;
    if (source === "hiringroom") {
        // La empresa es el subdominio del pedido, que no distingue mayúsculas: queda siempre en minúsculas
        const company = match[2].toLowerCase();
        return isHiringRoomCompany(company) ? { source, board: company, key: `${source}:${company}` } : null;
    }
    const board = match[3] ? `${match[2]}@eu` : match[2];
    return { source, board, key: `${source}:${board.toLowerCase()}` };
}

/**
 * "empresa:id", como va en el externalId de las ofertas. La empresa, en minúsculas: la identidad no cambia si se
 * corrige cómo está escrita y lo ya guardado se sigue reconociendo. El id de la publicación queda como viene.
 */
const atsId = (board: string, id: unknown) => `${board.toLowerCase()}:${id}`;

const USER_AGENT = "KeyWords job tracker (+https://kwtools.vercel.app)";
// Las páginas públicas de Computrabajo responden a un navegador, no a un cliente genérico
const BROWSER_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
/** Publicaciones que se piden en la lista de SmartRecruiters (un solo pedido, sin paginar). */
const SMARTRECRUITERS_LIST_LIMIT = 100;
/** Detalles que se piden por empresa en SmartRecruiters (un pedido por publicación). */
const SMARTRECRUITERS_MAX_DETAILS = 40;
/** Detalles de SmartRecruiters que se piden a la vez. */
const SMARTRECRUITERS_CONCURRENCY = 4;
const TIMEOUT_MS = 15_000;
/**
 * Tope de lo que se lee de una respuesta. Lo que llega lo decide el portal (y quien publica en él): sin tope,
 * una respuesta enorme se llevaba la memoria y el tiempo de la búsqueda de todos. El board de Greenhouse de
 * una empresa grande, con las descripciones, pesa unos pocos MB.
 */
export const MAX_JSON_BYTES = 16_000_000;
/** Una página de resultados o de detalle de Computrabajo pesa unos cientos de KB. */
export const MAX_TEXT_BYTES = 3_000_000;

/** El cuerpo de la respuesta como texto, leído de a partes: si pasa de `maxBytes` se corta y falla el pedido. */
async function readBody(response: Response, maxBytes: number, url: string): Promise<string> {
    const tooBig = () => new Error(`La respuesta supera los ${Math.round(maxBytes / 1_000_000)} MB (${url})`);
    if (!response.body) return "";
    // Si el portal ya dice que es más grande, ni se empieza a leer
    if (Number(response.headers.get("content-length")) > maxBytes) {
        await response.body.cancel().catch(() => undefined);
        throw tooBig();
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let received = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        // Se cuentan los bytes ya descomprimidos: una respuesta comprimida chica también puede ser enorme
        received += value.byteLength;
        if (received > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw tooBig();
        }
        text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
}

/** Saltos que se siguen como mucho: un portal que muda la dirección de su API usa uno o dos. */
const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const withoutWww = (hostname: string) => hostname.replace(/^www\./, "");

/** A dónde manda una redirección, solo si sigue en el mismo sitio (con o sin "www.") y por https. */
function redirectTarget(from: string, location: string | null): string {
    if (!location) throw new Error(`Redirección sin destino (${from})`);
    let target: URL;
    try {
        target = new URL(location, from);
    } catch {
        throw new Error(`Redirección con un destino que no se entiende (${from})`);
    }
    if (target.protocol !== "https:" || withoutWww(target.hostname) !== withoutWww(new URL(from).hostname)) {
        throw new Error(`Redirección a otro sitio (${from})`);
    }
    return target.href;
}

/** Tope de lo que se lee de un 404 o un 410: alcanza para el aviso corto de una API; el de una página web no interesa. */
const MAX_GONE_BYTES = 1_000;

/** El portal contestó, pero con un error: `status` dice cuál sin tener que leer el mensaje. */
export class HttpError extends Error {
    constructor(
        readonly status: number,
        message: string,
        /** Lo que dice la respuesta, solo en un 404 o un 410 y si es corta; si no, "". */
        readonly body = "",
        /** Contestó otra dirección que la que se pidió. */
        readonly redirected = false
    ) {
        super(message);
    }
}

/**
 * Un GET que no sigue redirecciones a ciegas. El pedido sale del servidor y lo comparten todos los perfiles: si un
 * portal (comprometido, con un redirect abierto o mudado de dominio) lo manda a otro lado, se corta en vez de pedir
 * la dirección que el portal indique. Un salto dentro del mismo sitio sí se sigue, hasta MAX_REDIRECTS.
 */
async function fetchSameSite(url: string, headers: Record<string, string>, abort?: AbortSignal, body?: string): Promise<Response> {
    // Un solo tope de tiempo para todos los saltos y la lectura del cuerpo; `abort` lo corta antes si la búsqueda
    // que hizo el pedido se cortó
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const signal = abort ? AbortSignal.any([timeout, abort]) : timeout;
    let current = url;
    for (let hops = 0; ; hops++) {
        const post = body === undefined ? {} : { method: "POST", body };
        const response = await fetch(current, { ...post, headers, signal, cache: "no-store", redirect: "manual" });
        if (!REDIRECT_STATUSES.has(response.status)) {
            if (response.ok) return response;
            const gone = response.status === 404 || response.status === 410;
            const said = gone ? await readBody(response, MAX_GONE_BYTES, url).catch(() => "") : "";
            throw new HttpError(response.status, `${response.status} ${response.statusText} (${url})`, said, hops > 0);
        }
        await response.body?.cancel().catch(() => undefined);
        if (hops >= MAX_REDIRECTS) throw new Error(`Demasiadas redirecciones (${url})`);
        // Un POST solo se repite si la redirección lo pide así (307, 308): con las otras se perdería el cuerpo
        if (body !== undefined && response.status !== 307 && response.status !== 308) {
            throw new Error(`Redirección que no conserva el pedido (${url})`);
        }
        current = redirectTarget(current, response.headers.get("location"));
    }
}

/**
 * Pedidos que salen a la vez hacia un mismo sitio, entre todas las búsquedas que corran en el proceso. Cada búsqueda
 * ya pide de a pocos, pero el cron busca para varios perfiles a la vez y una prueba de filtros puede coincidir con
 * otra: sin este tope, lo que le llega junto a un portal se multiplicaba por la cantidad de búsquedas en curso.
 * Es lo máximo que hacía una búsqueda sola (las 16 páginas de Computrabajo).
 */
export const HOST_CONCURRENCY = 16;
const hostSlots = new Map<string, { active: number; waiting: (() => void)[] }>();
/** En HiringRoom cada empresa tiene su subdominio, pero es un solo sitio: comparten el tope. */
const slotKey = (hostname: string) => (hostname.endsWith(".hiringroom.com") ? "hiringroom.com" : hostname);

/** Corre `task` cuando hay lugar para un pedido más a ese sitio; los que esperan pasan en orden de llegada. */
async function withHostSlot<T>(url: string, task: () => Promise<T>): Promise<T> {
    const site = slotKey(new URL(url).hostname);
    let slots = hostSlots.get(site);
    if (!slots) hostSlots.set(site, (slots = { active: 0, waiting: [] }));
    const queue = slots;
    if (queue.active >= HOST_CONCURRENCY) await new Promise<void>((resolve) => queue.waiting.push(resolve));
    else queue.active++;
    try {
        return await task();
    } finally {
        // El lugar pasa directo al que sigue; si no espera nadie, se libera
        const next = queue.waiting.shift();
        if (next) next();
        else if (--queue.active === 0) hostSlots.delete(site);
    }
}

// El tope de tiempo de cada pedido corre desde que le toca salir, no mientras espera su lugar

/** Un pedido que responde JSON, con los topes de tamaño, tiempo, redirecciones y pedidos a la vez por sitio. */
async function requestJson(url: string, headers: Record<string, string>, abort?: AbortSignal, body?: string): Promise<unknown> {
    return withHostSlot(url, async () => {
        const response = await fetchSameSite(url, { "User-Agent": USER_AGENT, Accept: "application/json", ...headers }, abort, body);
        return JSON.parse(await readBody(response, MAX_JSON_BYTES, url));
    });
}

export const getJsonFrom = (url: string, abort?: AbortSignal, headers: Record<string, string> = {}) => requestJson(url, headers, abort);

/** Como getJsonFrom, con un POST de JSON o de formulario. */
export async function postTo(
    url: string,
    body: { json: unknown } | { form: Record<string, string> },
    headers: Record<string, string> = {},
    abort?: AbortSignal
): Promise<unknown> {
    const [type, payload] =
        "json" in body
            ? ["application/json", JSON.stringify(body.json)]
            : ["application/x-www-form-urlencoded", new URLSearchParams(body.form).toString()];
    return requestJson(url, { "Content-Type": type, ...headers }, abort, payload);
}

/** Una página HTML pública, pedida como la pediría un navegador en Argentina. */
export async function getText(url: string, abort?: AbortSignal): Promise<string> {
    return withHostSlot(url, async () => {
        const response = await fetchSameSite(
            url,
            { "User-Agent": BROWSER_USER_AGENT, Accept: "text/html,application/xhtml+xml", "Accept-Language": "es-AR,es;q=0.9" },
            abort
        );
        return readBody(response, MAX_TEXT_BYTES, url);
    });
}

type GetJson = (url: string) => Promise<unknown>;

const GET_ON_BOARD_EXPAND = `&expand=["company","location_cities","location_regions","location_tenants","seniority"]`;
/**
 * Categorías de Get on Board que se leen enteras. Buscar el puesto en inglés trae solo una página y se pierde
 * lo que tiene el título en castellano ("Desarrollador/a Full-Stack Jr"); en estas está casi todo lo de desarrollo.
 */
const GET_ON_BOARD_CATEGORIES = ["programming", "machine-learning-ai"];
/** Páginas de 100 por categoría como máximo (Programación tiene unas 4): un tope por si el portal cambia. */
const GET_ON_BOARD_MAX_PAGES = 6;

async function getOnBoardCategory(category: string, get: GetJson): Promise<unknown[]> {
    const page = (number: number) =>
        get(`https://www.getonbrd.com/api/v0/categories/${category}/jobs?per_page=100&page=${number}${GET_ON_BOARD_EXPAND}`);
    const first = await page(1);
    const meta = isObject(first) && isObject(first.meta) ? first.meta : {};
    const total = Math.min(typeof meta.total_pages === "number" ? meta.total_pages : 1, GET_ON_BOARD_MAX_PAGES);
    const rest = await Promise.all(Array.from({ length: Math.max(0, total - 1) }, (_, index) => page(index + 2)));
    return [first, ...rest];
}

/** Get on Board: cada puesto buscado (sirve para cualquier rol) y las categorías de desarrollo enteras. */
export async function fetchGetOnBoard(terms: string[], get: GetJson): Promise<IngestedJob[]> {
    const [searches, ...categories] = await Promise.all([
        Promise.all(
            terms.map((term) => get(`https://www.getonbrd.com/api/v0/search/jobs?query=${encodeURIComponent(term)}&per_page=50${GET_ON_BOARD_EXPAND}`))
        ),
        ...GET_ON_BOARD_CATEGORIES.map((category) => getOnBoardCategory(category, get)),
    ]);
    return [...searches, ...categories.flat()].flatMap(parseGetOnBoard);
}

export type AggregatorOptions = Partial<Pick<BumeranRequest, "wantsTitle" | "deadline" | "warn">>;

/**
 * Ofertas recientes de un portal agregador. `terms` son los puestos buscados. Con `abort`, los pedidos se cortan
 * (y no sale ninguno más) cuando se corta la búsqueda que los pidió; pasarlo solo si nadie más espera estos pedidos.
 * `options` es lo que necesita Bumeran: su filtro de puestos, cuándo se le corta el tiempo a la búsqueda y dónde
 * avisar si no leyó todo.
 */
export async function fetchAggregator(
    source: AggregatorSource,
    terms: string[],
    abort?: AbortSignal,
    options: AggregatorOptions = {}
): Promise<IngestedJob[]> {
    const getJson: GetJson = (url) => getJsonFrom(url, abort);
    switch (source) {
        case "remotive":
            // Pide no consultar más de unas pocas veces por día: un pedido por búsqueda
            return parseRemotive(await getJson("https://remotive.com/api/remote-jobs?limit=200"));
        case "remoteok":
            return parseRemoteOk(await getJson("https://remoteok.com/api"));
        case "himalayas": {
            // La búsqueda con country=AR trae solo ofertas que aceptan candidatos desde Argentina (20 por página)
            const pages = await Promise.all(
                terms.slice(0, 6).flatMap((term) =>
                    [1, 2].map((page) =>
                        getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(term)}&country=AR&page=${page}`)
                    )
                )
            );
            return pages.flatMap(parseHimalayas);
        }
        case "getonbrd":
            return fetchGetOnBoard(terms, getJson);
        case "jobicy": {
            const results = await Promise.all(
                ["latam", "argentina"].map((geo) =>
                    getJson(`https://jobicy.com/api/v2/remote-jobs?count=50&geo=${geo}&industry=engineering`)
                )
            );
            return results.flatMap(parseJobicy);
        }
        case "computrabajo": {
            // Sin API: se leen las páginas de resultados por puesto y el detalle de las recientes. Pasan por job()
            // como las demás: mismos recortes y la misma comprobación del link
            const jobs = await fetchComputrabajo(terms, (url) => getText(url, abort));
            // Un detalle que no llegó solo deja afuera esa oferta; si fue por el corte, lo que hay está incompleto
            abort?.throwIfAborted();
            return compact(jobs.map(job));
        }
        case "bumeran": {
            const { wantsTitle, deadline, warn } = options;
            // Pide un detalle por aviso: sin saber cuáles son de los puestos buscados no se pide ninguno
            if (!wantsTitle) throw new Error("Bumeran necesita el filtro de puestos");
            const jobs = await fetchBumeran(terms, {
                post: postTo,
                get: (url, headers, signal) => getJsonFrom(url, signal, headers),
                wantsTitle,
                signal: abort,
                deadline,
                warn,
            });
            return compact(jobs.map(job));
        }
    }
}

/** Lo que publica hoy una empresa en su ATS. */
export interface AtsListing {
    /** Las publicaciones que se pudieron leer enteras. */
    jobs: IngestedJob[];
    /**
     * Ids ("empresa:id", como el externalId de las ofertas) de todo lo que el ATS dice que está publicado, se haya
     * podido leer o no. null si la lista no vino completa: con eso no se puede decir que una oferta ya no está.
     */
    openIds: string[] | null;
    /** La fuente no pudo leer todo: las ofertas que trae valen, y esto se anota como su problema. */
    warning?: string;
    /** El portal contestó 429 a una parte del pedido: conviene no pedirle más por un rato. */
    throttled?: boolean;
    /** Lo que faltó fue solo por tiempo: no se comparte con otras búsquedas ni se guarda. */
    outOfTime?: boolean;
}

/** Los ATS que contestan la lista en JSON; HiringRoom la manda en HTML y se lee en ./ats/hiringroom.ts. */
type JsonAts = Exclude<AtsSource, "hiringroom">;
/** Dónde viene la lista de publicaciones en la respuesta de cada ATS (null: la respuesta es la lista) y cuál es su id. */
const ATS_LIST: Record<JsonAts, { list: string | null; id: string }> = {
    greenhouse: { list: "jobs", id: "id" },
    lever: { list: null, id: "id" },
    ashby: { list: "jobs", id: "id" },
    workable: { list: "jobs", id: "shortcode" },
    smartrecruiters: { list: "content", id: "id" },
};

/**
 * La lista de publicaciones dentro de la respuesta de un ATS. Si no está donde tiene que estar, el pedido falló:
 * leerla como una lista vacía hacía pasar por cerradas todas las ofertas de esa empresa.
 */
function atsPostings(source: JsonAts, data: unknown): unknown[] {
    const { list } = ATS_LIST[source];
    const postings = list === null ? data : isObject(data) ? data[list] : undefined;
    if (!Array.isArray(postings)) throw new Error(`Respuesta inesperada de ${SOURCE_LABELS[source]}`);
    return postings;
}

/**
 * Los ids de todo lo publicado, tomados de la lista y no de las ofertas que se armaron con ella: una publicación sin
 * descripción no sirve como oferta, pero sigue abierta. null si el ATS avisa que hay más (`total`) o si alguna no trae id.
 */
function openIdsOf(source: JsonAts, board: string, postings: unknown[], total?: unknown): string[] | null {
    if (typeof total === "number" && total > postings.length) return null;
    const ids: string[] = [];
    for (const posting of postings) {
        const id = isObject(posting) ? posting[ATS_LIST[source].id] : undefined;
        if (typeof id !== "number" && !(typeof id === "string" && id)) return null;
        ids.push(atsId(board, id));
    }
    return ids;
}

/** Lo que necesita HiringRoom, que pide un detalle por aviso; los demás ATS no lo miran. */
export type AtsBoardOptions = Pick<HiringRoomRequest, "end" | "titleInterest" | "directoryName">;

/** Ofertas abiertas de una empresa en su ATS, y la lista de todo lo que publica. `abort`, como en fetchAggregator. */
export async function fetchAtsBoard(source: AtsSource, board: string, abort?: AbortSignal, options: AtsBoardOptions = {}): Promise<AtsListing> {
    if (source === "hiringroom") {
        const listing = await fetchHiringRoom(board, {
            get: getText,
            post: (url, form, signal) => postTo(url, { form }, {}, signal),
            signal: abort,
            ...options,
        });
        // Pasan por job() como las demás: mismos recortes y la misma comprobación del link
        return { ...listing, jobs: compact(listing.jobs.map(job)) };
    }
    const name = encodeURIComponent(board);
    const getJson: GetJson = (url) => getJsonFrom(url, abort);
    const get = async (url: string) => {
        const data = await getJson(url);
        return { data, postings: atsPostings(source, data) };
    };
    switch (source) {
        case "greenhouse": {
            const { data, postings } = await get(`https://boards-api.greenhouse.io/v1/boards/${name}/jobs?content=true`);
            const total = isObject(data) && isObject(data.meta) ? data.meta.total : undefined;
            return { jobs: parseGreenhouse(data, board), openIds: openIdsOf(source, board, postings, total) };
        }
        case "lever": {
            const host = LEVER_EU.test(board) ? "api.eu.lever.co" : "api.lever.co";
            const { data, postings } = await get(`https://${host}/v0/postings/${encodeURIComponent(leverAccount(board))}?mode=json`);
            return { jobs: parseLever(data, board), openIds: openIdsOf(source, board, postings) };
        }
        case "ashby": {
            const { data, postings } = await get(`https://api.ashbyhq.com/posting-api/job-board/${name}`);
            return { jobs: parseAshby(data, board), openIds: openIdsOf(source, board, postings) };
        }
        case "workable": {
            const { data, postings } = await get(`https://apply.workable.com/api/v1/widget/accounts/${name}?details=true`);
            return { jobs: parseWorkable(data, board), openIds: openIdsOf(source, board, postings) };
        }
        case "smartrecruiters": {
            // La lista no trae la descripción: se piden los detalles de las publicadas en Argentina
            const { data: list, postings } = await get(
                `https://api.smartrecruiters.com/v1/companies/${name}/postings?country=ar&limit=${SMARTRECRUITERS_LIST_LIMIT}`
            );
            const ids = postings
                .filter(isObject)
                .map((posting) => str(posting.id))
                .filter((id): id is string => !!id)
                .slice(0, SMARTRECRUITERS_MAX_DETAILS);
            // De a pocos: 40 pedidos juntos a la misma API por cada empresa era castigarla
            let throttled = false;
            const details = await mapLimit(ids, SMARTRECRUITERS_CONCURRENCY, (id) =>
                getJson(`https://api.smartrecruiters.com/v1/companies/${name}/postings/${encodeURIComponent(id)}`).catch((error) => {
                    if (error instanceof HttpError && error.status === 429) throttled = true;
                    return null;
                })
            );
            // Si los detalles faltan porque la búsqueda se cortó, lo que hay está incompleto: no vale como respuesta
            abort?.throwIfAborted();
            // Lo publicado es lo que dice la lista: un detalle que falló o que quedó fuera de los 40 sigue abierto.
            // Sin el total, una página llena no alcanza para saber si hay más.
            const total =
                isObject(list) && typeof list.totalFound === "number"
                    ? list.totalFound
                    : postings.length >= SMARTRECRUITERS_LIST_LIMIT
                      ? Infinity
                      : undefined;
            return {
                jobs: details.flatMap((detail) => parseSmartRecruitersPosting(detail, board) ?? []),
                openIds: openIdsOf(source, board, postings, total),
                throttled,
            };
        }
    }
}
