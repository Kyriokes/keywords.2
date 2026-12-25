import "server-only";

import prisma from "@/lib/prisma";
import { applyDestination, applyModeForUrl, isManualOffer } from "@/lib/applications/applyMode";
import { createApplicationForProfile } from "@/lib/applications/create";
import { linkKey } from "@/lib/applications/linkKey";
import { appendNote } from "@/lib/applications/notes";
import { matchByRequirements, matchReaches, offerSections, scoreOffer } from "@/lib/applications/match";
import { skipApplications } from "@/lib/applications/skip";
import { isTechnologyCategory } from "@/lib/keywords/categories";
import { detectKeywords } from "@/lib/keywords/dictionary";
import { classifyJobTitle } from "@/lib/positions/dictionary";
import { OTHER_ROLE } from "@/lib/positions/rules";
import { loadPreferenceRules, type PreferenceRules } from "@/lib/preferences/preferences";
import { LIMITS, type ActionResult } from "@/lib/validation";
import type { TitleInterest } from "./ats/hiringroom";
import { companyKey as companyKeyOf } from "./company";
import { OPEN_STATUSES } from "./closeDead";
import { canonicalBoard, employerName, otherSpelling } from "./employers";
import { DEFAULT_MAX_PER_COMPANY, companyWindowStart, countsForCompanyCap } from "./companyCap";
import {
    DEFAULT_WORK_MODES,
    SENIORITY_POLICIES,
    WORK_MODES,
    checkEligibility,
    mentionsPhrase,
    type EligibilityRules,
    type SeniorityPolicy,
    type WorkMode,
} from "./eligibility";
import {
    HttpError,
    AGGREGATOR_SOURCES,
    ATS_SOURCES,
    SEARCH_BY_TERM_SOURCES,
    fetchAggregator,
    fetchAtsBoard,
    mapLimit,
    parseAtsBoard,
    type AtsBoard,
    type AtsBoardOptions,
    type AggregatorSource,
    type AtsListing,
    type AtsSource,
    type IngestedJob,
} from "./sources";
import type { ListingStore } from "./listingStore";
import { saveFailedSearchRun, saveSearchRun } from "./record";
import { sourceEnd } from "./sourceTime";
import { requirementsSection } from "./stack";
import {
    REMEMBERED_DECISIONS,
    DUPLICATE_REASON_PREFIX,
    emptySourceStats,
    sourceLabel,
    sourceOf,
    type IngestedOfferInput,
    type RunTrigger,
    type SourceStats,
} from "./stats";
import { guardNotes, guardWarnings } from "./postingGuard";
import { buildNotes, closedNote } from "./summary";

/**
 * Pedidos compartidos entre los usuarios de una misma búsqueda: cada portal se consulta una
 * sola vez aunque lo usen muchos, para no castigar sus APIs ni el tiempo de la función.
 * Los portales no dicen qué tienen publicado en total: su `openIds` va siempre en null.
 */
export type FetchCache = Map<string, Promise<AtsListing>>;

export interface SearchSettingsInput {
    sources: string[];
    atsBoards: string[];
    minScore: number;
    maxPerRun: number;
    workModes: string[];
    seniorityPolicy: string;
    minRelocationSalaryUsd: number | null;
    /** Match desde el que una oferta sin advertencias y con el formulario en un ATS conocido entra aprobada; null = nunca. */
    autoApproveMinScore?: number | null;
    /** Sueldo mínimo (USD por mes): una oferta que publica menos se descarta; null = no mirar. */
    minSalaryUsdMonthly?: number | null;
    /** Ofertas de la misma empresa que pueden entrar en 30 días. */
    maxPerCompanyPerMonth?: number;
}

/** Qué pasó con una oferta de tus puestos: entró a la cola, entraría (modo prueba) o se descartó y por qué. */
export interface SearchDecision {
    externalId: string;
    title: string;
    company: string | null;
    location: string | null;
    url: string;
    status: "QUEUED" | "PASSES" | "REJECTED";
    reason: string | null;
    score: number | null;
    summary: string;
    /** Entró (o entraría) aprobada sin pasar por la cola. */
    autoApproved?: boolean;
}

export interface SearchRunResult {
    fetched: number;
    /** Las que no estaban en la cuenta. */
    fresh: number;
    matchedRole: number;
    /** Ofertas de tus puestos descartadas por los filtros o por el match con el CV. */
    filtered: number;
    created: number;
    /** De las creadas, las que entraron aprobadas sin pasar por la cola. */
    autoApproved: number;
    /** Pasan los filtros pero la cola ya estaba llena: entran en la próxima búsqueda. */
    deferred: number;
    /** Pasaron los filtros pero no se pudieron guardar; el motivo queda en la oferta y en `errors`. */
    failed: number;
    /** Ofertas de la cuenta que ya no están publicadas en su ATS y se descartaron. */
    closed: number;
    /** Empresas seguidas ("greenhouse:acme") de las que llegó la lista entera: sus ofertas ya se compararon con ella. */
    reviewedBoards: string[];
    /** Ofertas de la cuenta a las que se les sumó el formulario directo porque llegaron de nuevo desde su ATS. */
    enriched: number;
    decisions: SearchDecision[];
    errors: string[];
    summary: string;
    /** Todas las ofertas que llegaron, con lo que pasó con cada una. Sin tope: es lo que se guarda en las estadísticas. */
    offers: IngestedOfferInput[];
    /** Qué trajo cada pedido; la clave es la del pedido ("remotive", "greenhouse:stripe"). */
    bySource: Record<string, SourceStats>;
}

// Lo que se muestra en "Probar filtros"; más que esto no se llega a revisar a mano
const MAX_DECISIONS = 200;
/** Ofertas que no se pudieron guardar que se detallan en los errores de la corrida; las demás solo se cuentan. */
const MAX_SAVE_ERRORS = 5;

/** Categorías que forman el stack: si el título nombra alguna tecnología, al menos una tiene que estar en el CV. */
const STACK_CATEGORIES = new Set<string>(["LENGUAJE", "FRAMEWORK", "DATOS", "CLOUD_DEVOPS"]);
/** Con menos tecnologías en los requisitos no se puede decir que el stack es otro. */
const MIN_REQUIRED_STACK = 2;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Ventana en la que una oferta de la misma empresa y el mismo título cuenta como repetida. */
const DUPLICATE_WINDOW_DAYS = 45;
/** Empresas (ATS) que se consultan a la vez: un usuario puede seguir hasta 30 y cada una es un pedido o más. */
const BOARD_CONCURRENCY = 5;

const ingestKey = (job: IngestedJob) => `${job.source}:${job.externalId}`;
const isAtsSource = (source: string): source is AtsSource => (ATS_SOURCES as readonly string[]).includes(source);

/** Reglas de los filtros a partir de lo guardado; un valor desconocido vuelve al de por defecto. */
function toRules(settings: SearchSettingsInput, preferences: PreferenceRules): EligibilityRules {
    const workModes = settings.workModes.filter((mode): mode is WorkMode => (WORK_MODES as readonly string[]).includes(mode));
    const seniorityPolicy = (SENIORITY_POLICIES as readonly string[]).includes(settings.seniorityPolicy)
        ? (settings.seniorityPolicy as SeniorityPolicy)
        : "FLEXIBLE";
    return {
        workModes: workModes.length ? workModes : DEFAULT_WORK_MODES,
        seniorityPolicy,
        minScore: settings.minScore,
        minRelocationSalaryUsd: settings.minRelocationSalaryUsd,
        minSalaryUsdMonthly: settings.minSalaryUsdMonthly ?? null,
        avoidPhrases: preferences.avoidPhrases,
    };
}

function cached(cache: FetchCache, key: string, load: () => Promise<AtsListing>): Promise<AtsListing> {
    let pending = cache.get(key);
    if (!pending) {
        pending = load();
        cache.set(key, pending);
    }
    return pending;
}

/** Una postulación reciente de la cuenta, para detectar repetidas y contar por empresa. */
interface RecentApplication {
    id: string;
    source: string | null;
    externalId: string | null;
    status: string;
    applyUrl: string | null;
    company: string | null;
    jobTitle: string;
    date: Date;
    appliedAt: Date | null;
}

/** Lo que hace falta de una postulación reciente para decidir si una oferta nueva es la misma búsqueda. */
type RecentPosting = Pick<RecentApplication, "id" | "source" | "externalId" | "status" | "applyUrl">;

/** La misma búsqueda publicada en dos portales: misma empresa y mismo título sin nivel ni ruido. */
const duplicateKey = (companyKey: string, core: string) => `${companyKey}|${core}`;

/** El board de un ATS dentro del id de una oferta: "greenhouse:acme:123" → "greenhouse:acme"; null si vino de un portal. */
function atsBoardOf(externalId: string | null | undefined): string | null {
    const [source, board, id] = (externalId ?? "").split(":");
    return isAtsSource(source) && board && id ? `${source}:${board}` : null;
}

/**
 * Dos publicaciones del mismo board de un ATS con ids distintos son dos vacantes (otro equipo, otra sede) aunque
 * se llamen igual. Entre portales distintos no hay forma de saberlo y se toma como la misma búsqueda.
 */
function isOtherPosting(existing: RecentPosting, externalId: string): boolean {
    const board = atsBoardOf(externalId);
    return board !== null && board === atsBoardOf(existing.externalId) && existing.externalId !== externalId;
}

export interface SearchRunOptions {
    dryRun?: boolean;
    now?: Date;
    /** Corta la corrida: deja de evaluar, de escribir en la cuenta y de empezar pedidos nuevos a las fuentes. */
    signal?: AbortSignal;
    /**
     * Corta también los pedidos que estén en vuelo. Solo cuando `cache` es de esta corrida: si lo comparten otras
     * (los perfiles del cron), cortar una les cortaría el pedido a las demás.
     */
    abortRequests?: boolean;
    /** Cuándo se corta la corrida por tiempo (ms desde 1970), si tiene un tope: las fuentes lentas paran antes. */
    deadline?: number;
    /** Donde se anotan los ATS que contestaron 429. */
    throttled?: Set<AtsSource>;
    /** Respuestas de las fuentes guardadas de corridas anteriores: lo que está ahí no se vuelve a pedir y lo que se trae se guarda. */
    listings?: Pick<ListingStore, "get" | "set">;
    /**
     * Se llama antes de cada consulta que sí sale, con la fuente ("remotive", "greenhouse") y la clave del pedido
     * ("greenhouse:acme"; la del caché, con la empresa en minúsculas). Si tira, esa fuente no se consulta y queda anotada como caída con ese
     * mensaje; las demás siguen.
     */
    admit?: (source: string, key: string) => Promise<void>;
}

/**
 * Busca ofertas para un perfil y deja en la cola (READY) las que encajan con sus puestos y su CV
 * y pasan los filtros. Con `dryRun` no guarda nada: cuenta qué entraría y por qué se descarta el resto.
 */
export async function runJobSearch(
    profileId: string,
    settings: SearchSettingsInput,
    cache: FetchCache = new Map(),
    opts: SearchRunOptions = {}
): Promise<SearchRunResult> {
    const now = opts.now ?? new Date();
    const result: SearchRunResult = {
        fetched: 0,
        fresh: 0,
        matchedRole: 0,
        filtered: 0,
        created: 0,
        autoApproved: 0,
        deferred: 0,
        failed: 0,
        closed: 0,
        reviewedBoards: [],
        enriched: 0,
        decisions: [],
        errors: [],
        summary: "",
        offers: [],
        bySource: {},
    };
    const finish = (summary: string) => ({ ...result, summary });

    const [positions, activeCv, preferences] = await Promise.all([
        prisma.position.findMany({ where: { profileId }, select: { title: true } }),
        prisma.cV.findFirst({ where: { profileId, isPrimary: true }, select: { id: true } }),
        loadPreferenceRules(profileId),
    ]);
    if (positions.length === 0) return finish("Elegí tus puestos deseados en Mi perfil para poder buscar.");
    if (!activeCv) return finish("Cargá tu CV en Mi perfil para poder calcular qué ofertas te encajan.");

    const desired = new Set(positions.map((position) => position.title));
    const terms = positions.map((position) => position.title);

    // 1. Traer ofertas de todas las fuentes elegidas; si una falla, las demás siguen
    const aggregators = settings.sources.filter((source): source is AggregatorSource =>
        (AGGREGATOR_SOURCES as readonly string[]).includes(source)
    );
    // Cada empresa, escrita como la tiene el directorio: la API de algunos ATS distingue mayúsculas y lo guardado
    // en minúsculas se arregla solo. Va antes de armar la clave del caché, para que dos escrituras compartan pedido
    const boards = await Promise.all(settings.atsBoards.map(parseAtsBoard).filter((board) => board !== null).map(canonicalBoard));
    const requestSignal = opts.abortRequests ? opts.signal : undefined;
    // El mismo filtro de puestos de más abajo, para las fuentes que piden un detalle por aviso
    const titleInterest = async (title: string): Promise<TitleInterest> => {
        const { roleName } = await classifyJobTitle(title);
        if (roleName && desired.has(roleName)) return "MINE";
        // Solo se pueden elegir los puestos del diccionario, menos "Otros" (ver saveDesiredRoles)
        return roleName && roleName !== OTHER_ROLE ? "OTHERS" : "NONE";
    };
    const isDesiredTitle = async (title: string) => (await titleInterest(title)) === "MINE";
    /** Bumeran puede volver con parte de lo que había: la lista lleva el aviso. */
    const fetchBumeranListing = async (): Promise<AtsListing> => {
        let warning: { warning: string; outOfTime: boolean } | undefined;
        const jobs = await fetchAggregator("bumeran", terms, requestSignal, {
            wantsTitle: isDesiredTitle,
            deadline: opts.deadline,
            warn: (message, outOfTime) => {
                warning = { warning: message, outOfTime };
            },
        });
        return { jobs, openIds: null, ...warning };
    };
    /** Una consulta a una fuente: del caché de la corrida, de lo guardado de corridas anteriores o, si no, pedida. */
    const listingOf = (source: string, key: string, fetchListing: () => Promise<AtsListing>) =>
        cached(cache, key, async () => {
            const stored = opts.listings?.get(key);
            if (stored) return stored;
            // El caché va por la escritura exacta (una empresa mal escrita no le pisa la respuesta a la bien escrita),
            // pero el tope de consultas es por empresa: cambiar mayúsculas no da otra tanda
            await opts.admit?.(source, isAtsSource(source) ? key.toLowerCase() : key);
            // Lo que quedó a medias por falta de tiempo no le sirve a la búsqueda que sigue, que puede tener más
            const listing = await fetchListing().catch((error: unknown) => {
                if ((error as { outOfTime?: boolean }).outOfTime) cache.delete(key);
                throw error;
            });
            // Si la corrida se cortó mientras llegaba, puede estar incompleta: no se guarda para las siguientes
            requestSignal?.throwIfAborted();
            if (listing.outOfTime) cache.delete(key);
            else opts.listings?.set(key, listing);
            return listing;
        });
    // HiringRoom hace muchos pedidos por empresa: entre todas las que siga el perfil tienen el tiempo de una fuente
    const atsOptions: AtsBoardOptions = {
        end: sourceEnd(Date.now(), opts.deadline),
        titleInterest,
        directoryName: (company) => employerName(`hiringroom:${company}`),
    };
    /**
     * Lo que publica una empresa. Si la escritura guardada da 404 (hay ATS que distinguen mayúsculas) y el directorio
     * tiene otra, se prueba esa una sola vez. Cada escritura tiene su lugar en el caché.
     */
    const boardListing = async (board: AtsBoard) => {
        const ask = (spelled: string) =>
            listingOf(board.source, `${board.source}:${spelled}`, () => fetchAtsBoard(board.source, spelled, requestSignal, atsOptions));
        try {
            return await ask(board.board);
        } catch (error) {
            if (!(error instanceof HttpError && error.status === 404)) throw error;
            const other = await otherSpelling(board);
            if (!other) throw error;
            opts.signal?.throwIfAborted();
            return ask(other.board);
        }
    };
    const requests = [
        ...aggregators.map((source) => ({
            label: source,
            ats: null,
            // Los que buscan por puesto se cachean por lista de puestos; los demás devuelven lo último publicado
            load: () =>
                listingOf(source, SEARCH_BY_TERM_SOURCES.has(source) ? `${source}|${terms.join("|")}` : source, async () =>
                    source === "bumeran"
                        ? fetchBumeranListing()
                        : { jobs: await fetchAggregator(source, terms, requestSignal), openIds: null }
                ),
        })),
        ...boards.map((board) => ({ label: board.key, ats: board.source, load: () => boardListing(board) })),
    ];
    if (requests.length === 0) return finish("No hay fuentes activas.");

    const sourceStats = (label: string) => (result.bySource[label] ??= emptySourceStats());
    // Lo que cada board de ATS publica hoy, cuando su lista vino completa: contra eso se cierran las que ya no están
    const published = new Map<string, string[]>();
    // Las fuentes que respondieron a medias: sus ofertas entran igual
    const incomplete: { label: string; message: string }[] = [];
    const loadRequest = async (request: (typeof requests)[number]) => {
        const stats = sourceStats(request.label);
        try {
            // Una corrida cortada no empieza consultas nuevas. Va antes de tocar el caché de la corrida: un pedido
            // rechazado por este corte no tiene que quedarle a los otros perfiles que lo comparten
            opts.signal?.throwIfAborted();
            const { jobs, openIds, warning, throttled } = await request.load();
            if (throttled && request.ats) opts.throttled?.add(request.ats);
            if (warning) {
                stats.error = warning;
                stats.partial = true;
                incomplete.push({ label: request.label, message: warning });
            }
            if (openIds) published.set(request.label, openIds);
            return jobs;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            stats.error = message;
            if (error instanceof HttpError && error.status === 404) stats.notFound = true;
            if (error instanceof HttpError && error.status === 429 && request.ats) opts.throttled?.add(request.ats);
            result.errors.push(`${request.label}: ${message}`);
            return [];
        }
    };
    // Las estadísticas quedan en el orden de la configuración, no en el que respondan
    for (const request of requests) sourceStats(request.label);
    // Los portales son pocos y van juntos; las empresas pueden ser muchas y se consultan de a pocas
    const fetched = (
        await Promise.all([
            Promise.all(requests.slice(0, aggregators.length).map(loadRequest)),
            mapLimit(requests.slice(aggregators.length), BOARD_CONCURRENCY, loadRequest),
        ])
    ).flat();
    opts.signal?.throwIfAborted();

    const unique = new Map<string, IngestedJob>();
    for (const job of fetched.flat()) if (!unique.has(ingestKey(job))) unique.set(ingestKey(job), job);
    result.fetched = unique.size;

    // 2. Lo que ya está en la cuenta (por id de la fuente o por link) y lo reciente, para detectar repetidas
    //    entre portales y contar cuántas ofertas de cada empresa ya entraron.
    //    De la cuenta se leen, una sola vez por corrida, las mismas tres columnas cortas contra las que compara la
    //    creación (como mucho LIMITS.applicationsPerProfile filas): así una repetida se reconoce por la clave del
    //    link y no solo por el link exacto, sin una consulta por oferta.
    const jobs = Array.from(unique.values());
    const duplicateSince = new Date(now.getTime() - DUPLICATE_WINDOW_DAYS * DAY_MS);
    const companySince = companyWindowStart(now);
    const [existing, remembered, recent] = await Promise.all([
        prisma.jobApplication.findMany({
            where: { profileId },
            select: { externalId: true, link: true, applyUrl: true },
            take: LIMITS.applicationsPerProfile,
        }),
        // Lo que ya pasó por la cuenta según las búsquedas anteriores, siga estando o no: una postulación borrada
        // (incluso ya enviada) volvía a entrar al día siguiente mientras la oferta siguiera publicada
        prisma.ingestedOffer.findMany({
            where: {
                profileId,
                decision: { in: [...REMEMBERED_DECISIONS] },
                // Una repetida no se recuerda: pasada la ventana de repetidas se vuelve a evaluar. El reason null va
                // aparte porque el NOT de Prisma deja afuera los null.
                AND: [{ OR: [{ reason: null }, { NOT: { reason: { startsWith: DUPLICATE_REASON_PREFIX } } }] }],
                OR: [{ externalId: { in: jobs.map(ingestKey) } }, { url: { in: jobs.map((job) => job.url) } }],
            },
            select: { externalId: true, url: true },
        }),
        prisma.jobApplication.findMany({
            // Lo cargado hace poco y, para el tope por empresa, lo que se envió hace poco aunque se haya cargado antes
            where: { profileId, OR: [{ date: { gte: duplicateSince } }, { appliedAt: { gte: companySince } }] },
            select: {
                id: true, source: true, externalId: true, status: true, applyUrl: true,
                company: true, jobTitle: true, date: true, appliedAt: true,
            },
        }),
    ]);
    const seen = new Set(existing.flatMap((app) => [app.externalId, app.link].filter(Boolean)));
    // La misma regla que la creación (DUPLICATE_LINK): el link de la oferta nueva, por su clave, contra la
    // publicación y el formulario de las que ya están. Otra escritura del mismo link (barra final, parámetros de
    // seguimiento, http, www) pasaba este control, gastaba la evaluación y la creación la rechazaba igual.
    const accountLinkKeys = new Set(
        existing.flatMap((app) => [app.link, app.applyUrl].filter((url): url is string => !!url)).map(linkKey)
    );
    const passedThrough = new Set(remembered.flatMap((offer) => [offer.externalId, offer.url]));

    const companyCounts = new Map<string, number>();
    const recentIndex = new Map<string, RecentPosting[]>();
    const indexPosting = (key: string, posting: RecentPosting) => {
        const postings = recentIndex.get(key);
        if (postings) postings.push(posting);
        else recentIndex.set(key, [posting]);
    };
    for (const app of recent as RecentApplication[]) {
        const companyKey = companyKeyOf(app.company);
        if (!companyKey || !app.jobTitle) continue;
        if (countsForCompanyCap(app, companySince)) companyCounts.set(companyKey, (companyCounts.get(companyKey) ?? 0) + 1);
        // Una cargada antes de la ventana de repetidas está acá solo porque se envió hace poco
        if (app.date && app.date.getTime() < duplicateSince.getTime()) continue;
        const { core } = await classifyJobTitle(app.jobTitle);
        indexPosting(duplicateKey(companyKey, core), app);
    }
    const maxPerCompany = settings.maxPerCompanyPerMonth ?? DEFAULT_MAX_PER_COMPANY;
    // Las empresas a evitar se guardan como las escribió el usuario: se llevan a la misma clave que usa el tope,
    // para que "Mercado Libre" también evite al board "mercadolibre"
    const avoidCompanies = new Set(Array.from(preferences.avoidCompanyKeys, (company) => companyKeyOf(company)));
    // Una tecnología a evitar que el diccionario no conoce ("Salesforce Apex") no tiene id que comparar:
    // se busca como está escrita, como palabras enteras
    const avoidTechPhrases: string[] = [];
    for (const name of preferences.avoidTechNames) {
        if ((await detectKeywords(name)).length === 0) avoidTechPhrases.push(name);
    }

    const cvKeywordIds = (
        await prisma.cVKeyword.findMany({ where: { cvId: activeCv.id }, select: { keywordId: true } })
    ).map((keyword) => keyword.keywordId);
    const cvKeywordSet = new Set(cvKeywordIds);

    // 3. Filtrar por puesto deseado, por los filtros y por score; lo que pasa entra a la cola
    const rules = toRules(settings, preferences);
    const byRequirements = matchByRequirements();
    let passed = 0;
    let queueFull = false;
    const statsOf = (job: IngestedJob) => {
        const { source, board } = sourceOf(job);
        return sourceStats(board ? `${source}:${board}` : source);
    };
    // Cada oferta que llegó queda anotada, entre o no a la cola
    const record = (
        job: IngestedJob,
        offer: Omit<IngestedOfferInput, "externalId" | "source" | "board" | "title" | "company" | "location" | "url">
    ) => {
        const { source, board } = sourceOf(job);
        result.offers.push({
            externalId: ingestKey(job),
            source,
            board,
            title: job.title,
            company: job.company,
            location: job.location,
            url: job.url,
            ...offer,
        });
        const stats = statsOf(job);
        if (offer.decision === "REJECTED") stats.rejected++;
        if (offer.decision === "QUEUED" || offer.decision === "PASSES") stats.passed++;
    };
    type Decision = Pick<SearchDecision, "status" | "reason" | "score" | "summary" | "autoApproved">;
    /** Anota la oferta y la suma a la lista de decisiones, sin contarla: cada camino lleva su propio contador. */
    const note = (job: IngestedJob, role: Pick<IngestedOfferInput, "roleName" | "seniority">, decision: Decision) => {
        record(job, { ...role, decision: decision.status, reason: decision.reason, score: decision.score });
        if (result.decisions.length < MAX_DECISIONS) {
            result.decisions.push({
                externalId: ingestKey(job),
                title: job.title,
                company: job.company,
                location: job.location,
                url: job.url,
                ...decision,
            });
        }
    };
    const decide = (job: IngestedJob, role: Pick<IngestedOfferInput, "roleName" | "seniority">, decision: Decision) => {
        note(job, role, decision);
        if (decision.status === "REJECTED") result.filtered++;
        else passed++;
    };
    // Las que no se pudieron guardar van aparte de los pedidos que fallaron: el resumen nombra las fuentes caídas
    const saveErrors: string[] = [];

    for (const job of jobs) {
        // Si la corrida se soltó por tardar demasiado, no sigue escribiendo en la cuenta
        opts.signal?.throwIfAborted();
        statsOf(job).fetched++;
        if (seen.has(ingestKey(job)) || seen.has(job.url)) {
            record(job, { roleName: null, seniority: null, decision: "IN_ACCOUNT", reason: null, score: null });
            continue;
        }

        const { roleName, seniority: titleSeniority, highestSeniority, core } = await classifyJobTitle(job.title);
        const companyKey = companyKeyOf(job.company);

        // La misma búsqueda ya llegó por otro portal: no se duplica. Si la que está no tiene el formulario y
        // esta viene del ATS de la empresa, se le suma el link directo.
        const duplicate = companyKey
            ? recentIndex.get(duplicateKey(companyKey, core))?.find((posting) => !isOtherPosting(posting, ingestKey(job)))
            : undefined;
        if (duplicate) {
            record(job, {
                roleName,
                seniority: titleSeniority,
                decision: "IN_ACCOUNT",
                reason: `${DUPLICATE_REASON_PREFIX}: ya está desde ${sourceLabel(duplicate.source)}`,
                score: null,
            });
            const canEnrich = (OPEN_STATUSES as readonly string[]).includes(duplicate.status) && !duplicate.applyUrl && isAtsSource(job.source) && job.applyUrl;
            if (canEnrich && !opts.dryRun) {
                const current = await prisma.jobApplication.findUnique({ where: { id: duplicate.id }, select: { notes: true } });
                opts.signal?.throwIfAborted();
                await prisma.jobApplication.update({
                    where: { id: duplicate.id },
                    data: {
                        applyUrl: job.applyUrl,
                        // Si faltaba, era con el link anterior: con este se vuelve a contar (./closeDead.ts)
                        linkMissedAt: null,
                        notes: appendNote(current?.notes, `Formulario directo encontrado en ${sourceLabel(job.source)}`),
                    },
                });
                duplicate.applyUrl = job.applyUrl;
                result.enriched++;
            }
            continue;
        }

        // Ya pasó por la cuenta y el usuario la borró, o está en la cuenta con el link escrito de otra forma (o como
        // formulario de otra oferta): no entra. Va después de las repetidas para que una copia que llega del ATS
        // siga sumándole el formulario directo a la que está en la cuenta.
        if (passedThrough.has(ingestKey(job)) || passedThrough.has(job.url) || accountLinkKeys.has(linkKey(job.url))) {
            record(job, { roleName, seniority: titleSeniority, decision: "IN_ACCOUNT", reason: null, score: null });
            continue;
        }

        result.fresh++;
        statsOf(job).fresh++;

        if (!roleName || !desired.has(roleName)) {
            record(job, { roleName, seniority: titleSeniority, decision: "OTHER_ROLE", reason: null, score: null });
            continue;
        }
        result.matchedRole++;
        statsOf(job).matchedRole++;

        const description = job.description.slice(0, LIMITS.jobDescription);
        const eligibility = checkEligibility(
            {
                source: job.source,
                title: job.title,
                location: job.location,
                description,
                // Con un rango de niveles ("Sr/Ssr") el título no tiene nivel, pero los filtros miran el más alto
                seniority: titleSeniority ?? highestSeniority,
                seniorityHint: job.seniorityHint,
                workModeHint: job.workModeHint,
                roleName,
                salaryUsdMonthly: job.salaryUsdMonthly,
                salaryMaxUsdMonthly: job.salaryMaxUsdMonthly,
            },
            rules
        );
        // Lo que encontró el filtro de texto no descarta la oferta: la deja para que la mire el usuario
        eligibility.warnings.push(...guardWarnings(job.findings ?? []));
        // El nivel que se guarda no es el más alto de un rango: ese título queda con el que diga el portal, o sin nivel
        const rangeOnly = titleSeniority === null && highestSeniority !== null;
        const role = { roleName, seniority: rangeOnly ? job.seniorityHint ?? null : eligibility.seniority ?? titleSeniority };
        const reject = (reason: string, score: number | null = null) =>
            decide(job, role, { status: "REJECTED", reason, score, summary: eligibility.summary });

        if (companyKey && avoidCompanies.has(companyKey)) {
            reject(`Evitás ${job.company}`);
            continue;
        }
        const perCompany = companyKey ? companyCounts.get(companyKey) ?? 0 : 0;
        if (companyKey && perCompany >= maxPerCompany) {
            reject(`Ya tenés ${perCompany} ofertas de ${job.company} este mes`);
            continue;
        }

        if (eligibility.blockers.length) {
            reject(eligibility.blockers.join(" · "));
            continue;
        }

        // Una tecnología que el usuario evita descarta la oferta la nombre donde la nombre, en el título o en
        // cualquier parte de la descripción. Cuentan las tecnologías (también las herramientas), no las metodologías
        // ni las habilidades blandas: casi todos los avisos nombran alguna.
        const keywords = await detectKeywords(description);
        const avoidedTech =
            [...(await detectKeywords(job.title)), ...keywords].find(
                (keyword) => isTechnologyCategory(keyword.category) && preferences.avoidTechKeywordIds.has(keyword.id)
            )?.name ?? avoidTechPhrases.find((name) => mentionsPhrase(job.title, name) || mentionsPhrase(description, name));
        if (avoidedTech) {
            reject(`Evitás ${avoidedTech}`);
            continue;
        }

        // El stack del título no descarta por sí solo (con IA, un lenguaje nuevo no es un impedimento). Lo que la
        // sección de requisitos nombra es lo que de verdad piden: si ninguna está en el CV, es otro stack
        const section = requirementsSection(description);
        const requiredStack = section ? (await detectKeywords(section)).filter((keyword) => STACK_CATEGORIES.has(keyword.category)) : [];
        if (requiredStack.length >= MIN_REQUIRED_STACK && !requiredStack.some((keyword) => cvKeywordSet.has(keyword.id))) {
            reject(`Los requisitos piden ${requiredStack.slice(0, 4).map((keyword) => keyword.name).join(", ")}`);
            continue;
        }

        // Con el match de siempre las secciones solo hacen falta para la nota: se leen más abajo, si la oferta entra
        let sections = byRequirements ? await offerSections(description, keywords, detectKeywords) : null;
        const match = scoreOffer({ all: keywords, required: sections?.required ?? [], preferred: sections?.preferred ?? [], cvKeywordIds }, byRequirements);
        const { score } = match;
        if (score === null || score < eligibility.minScore) {
            reject(score === null ? "Sin keywords para comparar con el CV" : `Match ${score}% (mínimo ${eligibility.minScore}%)`, score);
            continue;
        }

        // Quién la envía sale de la misma regla que usa la creación (isManualOffer): alcanza con que la publicación
        // o el formulario estén en un portal manual. Mirando un solo link, una oferta publicada en un portal manual
        // con el formulario en otro dominio entraba aprobada y se guardaba como "la envía el usuario".
        const applyMode = isManualOffer(job.url, job.applyUrl) ? "UNSUPPORTED" : applyModeForUrl(job.applyUrl ?? job.url);
        // Sin revisión solo entra lo que tiene un destino conocido: la oferta llegó del ATS de la empresa o el portal
        // dio el formulario aparte y está en un ATS de la lista. En el resto, a dónde lleva el aviso lo decide quien
        // lo publicó (o el link ni siquiera se pudo leer): eso pasa por la cola.
        const knownDestination = isAtsSource(job.source) || (!!job.applyUrl && applyDestination(job.applyUrl).knownAts);
        const autoApprove =
            settings.autoApproveMinScore != null &&
            // Los dos mínimos, con los dos números: el match nuevo no puede aprobar algo que el de siempre dejaba afuera
            matchReaches(match, Math.max(settings.autoApproveMinScore, eligibility.minScore)) &&
            applyMode === "EXTERNAL_FORM" &&
            knownDestination &&
            eligibility.warnings.length === 0;
        const passes = { status: "PASSES" as const, reason: null, score, summary: eligibility.summary, autoApproved: autoApprove };

        if (opts.dryRun) {
            decide(job, role, passes);
            if (companyKey) companyCounts.set(companyKey, perCompany + 1);
            continue;
        }

        // Con la cola llena se sigue evaluando: lo que pasa queda anotado y entra en la próxima búsqueda
        if (result.created >= settings.maxPerRun) queueFull = true;
        if (queueFull) {
            result.deferred++;
            decide(job, role, passes);
            continue;
        }

        // Las tecnologías del stack que faltan, de más a menos mencionadas: con eso se decide sin abrir la oferta
        const missingOf = (technologies: typeof keywords) =>
            technologies
                .filter((keyword) => STACK_CATEGORIES.has(keyword.category) && !cvKeywordSet.has(keyword.id))
                .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
                .map((keyword) => keyword.name);
        sections ??= await offerSections(description, keywords, detectKeywords);
        const { required, preferred } = sections;
        // Si el aviso no separa lo que exige de lo que desea, falta todo lo que nombra
        const missing =
            required.length + preferred.length === 0
                ? { missing: missingOf(keywords) }
                : {
                      missing: missingOf(required),
                      missingUnrequired: {
                          preferred: missingOf(preferred),
                          other: missingOf(keywords.filter((keyword) => !required.includes(keyword) && !preferred.includes(keyword))),
                      },
                  };
        const input = {
            jobTitle: job.title,
            jobDescription: description,
            link: job.url,
            applyUrl: job.applyUrl ?? undefined,
            company: job.company ?? undefined,
            source: job.source,
            externalId: ingestKey(job),
            applyMode,
            status: autoApprove ? "APPROVED" : "READY",
            score,
            seniority: eligibility.seniority ?? undefined,
            notes: buildNotes(
                {
                    summary: eligibility.summary,
                    publishedAt: job.publishedAt,
                    score,
                    ...missing,
                    warnings: [...eligibility.warnings, ...guardNotes(job.findings ?? [])],
                },
                now
            ),
            positionTitle: roleName,
            detectedWords: [],
        };
        // La aprobación automática queda anotada como tal: no la dio el usuario ni el agente. Lo de arriba espera
        // al diccionario: si la corrida se soltó mientras tanto, no se crea.
        opts.signal?.throwIfAborted();
        const created = autoApprove
            ? await createApplicationForProfile(profileId, input, { approvedBy: "AUTO" })
            : await createApplicationForProfile(profileId, input);
        if (!created.ok) {
            // Sin lugar (por cantidad o por espacio) no tiene sentido seguir probando con el resto
            if (created.code === "LIMIT_REACHED" || created.code === "STORAGE_FULL") {
                result.errors.push(created.message);
                queueFull = true;
                result.deferred++;
                decide(job, role, passes);
                continue;
            }
            if (created.code === "DUPLICATE_LINK") {
                // Ya está en la cuenta y la lectura del principio no la vio (se cargó mientras corría la búsqueda,
                // por ejemplo). No es una falla ni un error para mostrar: no es nueva ni de las que había que
                // evaluar, así que sale de esas cuentas y queda anotada como ya en la cuenta, que es lo que hace
                // que la búsqueda siguiente no la vuelva a intentar
                result.fresh--;
                result.matchedRole--;
                statsOf(job).fresh--;
                statsOf(job).matchedRole--;
                seen.add(job.url);
                accountLinkKeys.add(linkKey(job.url));
                record(job, { ...role, decision: "IN_ACCOUNT", reason: null, score: null });
                continue;
            }
            // No se pudo guardar: queda dicho por qué, en la oferta y en los errores de la corrida. Antes figuraba
            // como "pasa los filtros" para siempre, sin que ningún número lo contara.
            result.failed++;
            if (saveErrors.length < MAX_SAVE_ERRORS) saveErrors.push(`No se pudo guardar la oferta ${ingestKey(job)}: ${created.message}`);
            note(job, role, { status: "REJECTED", reason: `No se pudo guardar: ${created.message}`, score, summary: eligibility.summary });
            continue;
        }
        result.created++;
        // Si el mismo link llega con otro id (dos portales, la misma publicación), ya no se intenta crear de nuevo;
        // tampoco si llega con otra escritura o si es el formulario de la que se acaba de crear
        seen.add(job.url);
        for (const url of [job.url, job.applyUrl]) if (url) accountLinkKeys.add(linkKey(url));
        if (autoApprove) result.autoApproved++;
        if (companyKey) {
            companyCounts.set(companyKey, perCompany + 1);
            // Si la misma búsqueda llega por otro portal en esta corrida, ya cuenta como repetida
            indexPosting(duplicateKey(companyKey, core), {
                id: created.data.application.id,
                source: job.source,
                externalId: ingestKey(job),
                status: autoApprove ? "APPROVED" : "READY",
                applyUrl: job.applyUrl,
            });
        }
        decide(job, role, { status: "QUEUED", reason: null, score, summary: eligibility.summary, autoApproved: autoApprove });
    }

    // 4. Las ofertas que seguíamos en un ATS y ya no aparecen en él están cerradas
    opts.signal?.throwIfAborted();
    const complete = boards.filter(({ key }) => !(result.bySource[key]?.error && !result.bySource[key].partial) && published.has(key));
    result.reviewedBoards = complete.map(({ key }) => key);
    if (!opts.dryRun) result.closed = await closeMissingBoardOffers(profileId, complete, result.bySource, published, unique, opts.signal);

    // "Fallaron" nombra las fuentes que no respondieron; las ofertas que no se guardaron tienen su propia frase
    const failedRequests = result.errors.map((error) => error.split(":")[0]);
    result.errors.push(...incomplete.map(({ label, message }) => `${label}: ${message}`), ...saveErrors);

    const outcome = opts.dryRun ? `${passed} entrarían a la cola` : `${result.created} nuevas en la cola`;
    const autoApproved = result.autoApproved
        ? ` (${result.autoApproved} ${result.autoApproved === 1 ? "aprobada sola" : "aprobadas solas"})`
        : "";
    return finish(
        `${result.fetched} ofertas revisadas, ${result.matchedRole} de tus puestos, ${result.filtered} descartadas por los filtros, ${outcome}${autoApproved}.` +
            (failedRequests.length ? ` Fallaron: ${Array.from(new Set(failedRequests.map(sourceLabel))).join(", ")}.` : "") +
            (incomplete.length ? ` Llegaron incompletas: ${Array.from(new Set(incomplete.map(({ label }) => sourceLabel(label.split(":")[0])))).join(", ")}.` : "") +
            (result.deferred === 1 ? " 1 más pasa los filtros y entra en la próxima búsqueda." : "") +
            (result.deferred > 1 ? ` ${result.deferred} más pasan los filtros y entran en la próxima búsqueda.` : "") +
            (result.failed === 1 ? " 1 pasó los filtros pero no se pudo guardar." : "") +
            (result.failed > 1 ? ` ${result.failed} pasaron los filtros pero no se pudieron guardar.` : "") +
            closedNote(result.closed)
    );
}

/**
 * Lo que la búsqueda anterior anotó de cada board, leído con cuidado: viene de una columna JSON. La anterior es la
 * última que llegó a consultar alguna fuente: una corrida que se cortó o falló queda guardada sin fuentes y no dice
 * nada de ningún board (si contara, un perfil que se corta seguido nunca llegaría a cerrar una oferta).
 */
async function previousBoardStats(profileId: string): Promise<Map<string, { fetched: number; missing: Set<string> }>> {
    const previous = await prisma.searchRun.findFirst({
        where: { profileId, NOT: { bySource: { equals: {} } } },
        orderBy: { startedAt: "desc" },
        select: { bySource: true },
    });
    const boards = new Map<string, { fetched: number; missing: Set<string> }>();
    const bySource = previous?.bySource;
    if (!bySource || typeof bySource !== "object" || Array.isArray(bySource)) return boards;
    for (const [label, stats] of Object.entries(bySource)) {
        // Si esa vez el board falló, lo que haya anotado no dice nada sobre qué estaba publicado
        if (!stats || typeof stats !== "object" || Array.isArray(stats) || (stats.error && stats.partial !== true)) continue;
        const missing = Array.isArray(stats.missing) ? stats.missing.filter((id): id is string => typeof id === "string") : [];
        boards.set(label, { fetched: typeof stats.fetched === "number" ? stats.fetched : 0, missing: new Set(missing) });
    }
    return boards;
}

/**
 * Descarta (CLOSED) las ofertas READY/APPROVED que su ATS dejó de publicar. Cerrar de más le saca al usuario
 * ofertas que ya aprobó y siguen abiertas, así que solo se cierra con evidencia firme:
 * - el board respondió (aunque sea con algún aviso sin leer) y mandó la lista completa de lo que publica (no alcanza
 *   con lo que se llegó a leer): son los de `complete`;
 * - la oferta falta en dos búsquedas seguidas: la primera vez solo queda anotada en las estadísticas del board;
 * - si el board pasó de tener ofertas a ninguna de una búsqueda a la otra, todavía no se cierra nada: es más
 *   probable una respuesta rota que una empresa que cerró todo de golpe.
 */
async function closeMissingBoardOffers(
    profileId: string,
    complete: AtsBoard[],
    bySource: Record<string, SourceStats>,
    published: Map<string, string[]>,
    fetched: Map<string, IngestedJob>,
    signal?: AbortSignal
): Promise<number> {
    if (complete.length === 0) return 0;

    const open = await prisma.jobApplication.findMany({
        where: {
            profileId,
            status: { in: [...OPEN_STATUSES] },
            OR: complete.map(({ key }) => ({ externalId: { startsWith: `${key}:` } })),
        },
        select: { id: true, externalId: true },
    });

    // Lo que hoy falta en cada board queda anotado: es lo que la búsqueda siguiente compara
    const missing = new Map<string, { id: string; externalId: string }[]>();
    for (const { source, key: label } of complete) {
        const listed = new Set(published.get(label)!.map((id) => `${source}:${id}`));
        const gone = open.flatMap((app) =>
            app.externalId?.startsWith(`${label}:`) && !listed.has(app.externalId) && !fetched.has(app.externalId)
                ? [{ id: app.id, externalId: app.externalId }]
                : []
        );
        if (gone.length === 0) continue;
        missing.set(label, gone);
        bySource[label].missing = gone.map((app) => app.externalId);
    }
    if (missing.size === 0) return 0;

    const previous = await previousBoardStats(profileId);
    const stale: { id: string; externalId: string }[] = [];
    for (const [label, gone] of missing) {
        const before = previous.get(label);
        if (!before) continue;
        if (published.get(label)!.length === 0 && before.fetched > 0) continue;
        stale.push(...gone.filter((app) => before.missing.has(app.externalId)));
    }
    if (stale.length === 0) return 0;

    // Las lecturas de arriba pueden tardar: una corrida ya soltada por tiempo no cierra nada
    signal?.throwIfAborted();
    const { skipped } = await skipApplications(
        profileId,
        stale.map((app) => ({
            id: app.id,
            reason: "CLOSED" as const,
            detail: `Ya no está publicada en ${sourceLabel(app.externalId.split(":")[0])}`,
        })),
        OPEN_STATUSES
    );
    return skipped.length;
}

/** Corre la búsqueda y guarda cuándo fue, qué encontró y qué trajo cada portal, para mostrarlo en la app. */
export async function runAndRecord(
    profileId: string,
    settings: SearchSettingsInput,
    cache?: FetchCache,
    trigger: RunTrigger = "CRON",
    opts: Pick<SearchRunOptions, "signal" | "deadline" | "throttled"> = {}
): Promise<SearchRunResult> {
    const startedAt = Date.now();
    const result = await runJobSearch(profileId, settings, cache, opts);
    // Si el tope venció en el último paso, el cron ya la dio por cortada y lo dejó anotado: no se pisa con el resumen
    opts.signal?.throwIfAborted();
    const durationMs = Date.now() - startedAt;
    if (result.errors.length) console.warn(`Job search for ${profileId}:`, result.errors);
    await prisma.jobSearchSettings.update({
        where: { profileId },
        data: { lastRunAt: new Date(), lastResult: result.summary },
    });
    // Las estadísticas nunca rompen la búsqueda: las ofertas ya están en la cola
    try {
        opts.signal?.throwIfAborted();
        await saveSearchRun(profileId, trigger, result, durationMs);
    } catch (error) {
        console.error("Search stats not saved:", error);
    }
    return result;
}

/** `summary` es el resumen que quedó guardado; con `closed` y `reviewedBoards` sigue la revisión de ./closeDead.ts. */
export type ScheduledSearchOutcome =
    | ({ status: "DONE" } & Pick<SearchRunResult, "created" | "closed" | "summary" | "reviewedBoards">)
    | { status: "SKIPPED" | "TIMEOUT" | "FAILED" };

/**
 * La búsqueda de un perfil dentro del cron. Nunca tira: un perfil que falla no frena a los demás.
 *
 * La corrida se reserva (lastRunAt) ANTES de empezar y solo si nadie la movió desde que el cron la leyó. El cron
 * atiende primero al que hace más que no se busca: si se anotara recién al terminar, un perfil que hace caer la
 * función quedaría primero para siempre y nadie más tendría su búsqueda. Por eso tampoco se devuelve la reserva
 * cuando falla: va al final de la fila y se reintenta en la próxima.
 *
 * `timeoutMs` es el tope del perfil: pasado ese tiempo se lo suelta y la búsqueda colgada deja de escribir.
 * La corrida que se corta o falla también queda en las estadísticas (saveFailedSearchRun), con lo que pasó.
 * En `throttled` se anotan los ATS que contestaron 429, termine bien o no.
 */
export async function runScheduledSearch(
    settings: SearchSettingsInput & { profileId: string; lastRunAt: Date | null },
    cache: FetchCache,
    timeoutMs: number,
    throttled?: Set<AtsSource>
): Promise<ScheduledSearchOutcome> {
    const { profileId } = settings;
    try {
        const claimed = await prisma.jobSearchSettings.updateMany({
            where: { profileId, enabled: true, lastRunAt: settings.lastRunAt },
            data: { lastRunAt: new Date() },
        });
        // Otra corrida del cron o un "Buscar ahora" la tomó primero (o el usuario la desactivó recién)
        if (claimed.count === 0) return { status: "SKIPPED" };
    } catch (error) {
        console.error(`Job search not claimed for ${profileId}:`, error);
        return { status: "FAILED" };
    }

    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            timedOut = true;
            const error = new Error(`La búsqueda tardó más de ${Math.round(timeoutMs / 1000)} s`);
            controller.abort(error);
            reject(error);
        }, timeoutMs);
    });
    const run = runAndRecord(profileId, settings, cache, "CRON", { signal: controller.signal, deadline, throttled });
    // Si se la suelta por tiempo, cuando termine (cortada) nadie la espera: que no quede como error sin atender
    run.catch(() => undefined);
    try {
        const result = await Promise.race([run, timeout]);
        const { created, closed, summary, reviewedBoards } = result;
        return { status: "DONE", created, closed, summary, reviewedBoards };
    } catch (error) {
        console.error(`Job search failed for ${profileId}:`, error);
        // La fecha ya se movió con la reserva: que el resultado viejo no quede como si fuera de hoy
        await prisma.jobSearchSettings
            .updateMany({ where: { profileId }, data: { lastResult: "La búsqueda automática no llegó a terminar. Se vuelve a intentar en la próxima." } })
            .catch((saveError) => console.error("Search failure not saved:", saveError));
        // El detalle de un error interno queda en el log de arriba: esto lo lee el usuario en sus estadísticas
        const outcome = timedOut
            ? `La búsqueda automática se cortó: tardó más de ${Math.round(timeoutMs / 1000)} s.`
            : "La búsqueda automática falló antes de terminar.";
        await saveFailedSearchRun(profileId, "CRON", outcome, Date.now() - startedAt).catch((saveError) =>
            console.error("Failed search run not saved:", saveError)
        );
        return { status: timedOut ? "TIMEOUT" : "FAILED" };
    } finally {
        clearTimeout(timer);
    }
}

// Buscar a mano también consulta APIs ajenas: como mucho una vez por hora
const MANUAL_RUN_INTERVAL_MS = 60 * 60 * 1000;

/** Corre ahora la búsqueda guardada del perfil, como mucho una vez por hora. La usan "Buscar ahora" y el agente. */
export async function runSavedSearch(
    profileId: string,
    trigger: RunTrigger
): Promise<ActionResult<{ summary: string; created: number }>> {
    const settings = await prisma.jobSearchSettings.findUnique({ where: { profileId } });
    if (!settings) return { ok: false, code: "NOT_CONFIGURED", message: "Guardá la configuración de la búsqueda antes de buscar." };

    // La corrida se reserva en la base antes de empezar: si llegan dos pedidos juntos (dos clics, o el agente
    // repitiendo la llamada), uno solo busca. Sin esto los dos creaban las mismas ofertas en la cola.
    const now = Date.now();
    const claimed = await prisma.jobSearchSettings.updateMany({
        where: { profileId, OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(now - MANUAL_RUN_INTERVAL_MS) } }] },
        data: { lastRunAt: new Date(now) },
    });
    if (claimed.count === 0) {
        // Si la última que leímos ya era vieja, otro pedido acaba de reservarla: falta la hora entera
        const elapsed = settings.lastRunAt ? now - settings.lastRunAt.getTime() : Infinity;
        const remaining = elapsed < MANUAL_RUN_INTERVAL_MS ? MANUAL_RUN_INTERVAL_MS - elapsed : MANUAL_RUN_INTERVAL_MS;
        const minutes = Math.max(1, Math.ceil(remaining / 60_000));
        return { ok: false, code: "TOO_SOON", message: `Ya se buscó hace poco. Podés volver a buscar en ${minutes} min.` };
    }

    try {
        const result = await runAndRecord(profileId, settings, undefined, trigger);
        return { ok: true, data: { summary: result.summary, created: result.created } };
    } catch (error) {
        // Si la búsqueda no llegó a terminar, la reserva se devuelve para poder reintentar enseguida
        await prisma.jobSearchSettings
            .updateMany({ where: { profileId }, data: { lastRunAt: settings.lastRunAt } })
            .catch((restoreError) => console.error("Search claim not released:", restoreError));
        throw error;
    }
}
