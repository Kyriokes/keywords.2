// Tipos y constantes de las estadísticas de la búsqueda. Sin Prisma: lo pueden importar los componentes.
import { ATS_SOURCES, SOURCE_LABELS, type IngestedJob } from "./sources";

/** Quién disparó la búsqueda: el cron diario, "Buscar ahora" o el agente (`search_now`). */
export const RUN_TRIGGERS = ["CRON", "MANUAL", "AGENT"] as const;
export type RunTrigger = typeof RUN_TRIGGERS[number];

export const OFFER_DECISIONS = ["QUEUED", "PASSES", "REJECTED", "OTHER_ROLE", "IN_ACCOUNT"] as const;
export type OfferDecision = typeof OFFER_DECISIONS[number];
export const DECISION_LABELS: Record<OfferDecision, string> = {
    QUEUED: "Entró a la cola",
    PASSES: "Pasa los filtros; entra en la próxima búsqueda",
    REJECTED: "Descartada por los filtros",
    OTHER_ROLE: "No es de tus puestos",
    IN_ACCOUNT: "Ya estaba en tu cuenta",
};

/**
 * Decisiones que dicen que la oferta ya pasó por la cuenta: entró a la cola o ya estaba (cargada a mano o por el
 * agente). La búsqueda no la vuelve a traer aunque después se haya borrado la postulación. Las repetidas de otra
 * también se guardan IN_ACCOUNT, pero no cuentan (isRememberedOffer).
 */
export const REMEMBERED_DECISIONS: readonly OfferDecision[] = ["QUEUED", "IN_ACCOUNT"];

/**
 * Comienzo del motivo de una oferta IN_ACCOUNT que se tomó como repetida de otra (misma empresa y título, en la ventana
 * de repetidas). Esa no es memoria de la cuenta: pasada la ventana se vuelve a evaluar.
 */
export const DUPLICATE_REASON_PREFIX = "Repetida";

export function isDuplicateReason(reason: string | null | undefined): boolean {
    return !!reason?.startsWith(DUPLICATE_REASON_PREFIX);
}

/** Si una fila de IngestedOffer recuerda que la oferta pasó por la cuenta. */
export function isRememberedOffer(offer: { decision: string; reason: string | null }): boolean {
    return (REMEMBERED_DECISIONS as readonly string[]).includes(offer.decision) && !isDuplicateReason(offer.reason);
}

/** Qué pasó con una fuente en una búsqueda. `fetched` cuenta repetidas; `fresh`, las que no estaban en la cuenta. */
export interface SourceStats {
    fetched: number;
    fresh: number;
    matchedRole: number;
    passed: number;
    rejected: number;
    error: string | null;
    /**
     * La fuente contestó, pero a medias: `error` es su aviso. No es un board caído: si la lista de lo que publica vino
     * entera, sirve igual para cerrar ofertas. Las corridas guardadas sin la marca se toman como caídas.
     */
    partial?: boolean;
    /**
     * Solo en el board de un ATS: respondió 404, o sea que esa empresa no existe ahí. Ningún otro error lo pone
     * (timeout, 403, 429 y 5xx son "no se sabe"); con varios seguidos se la marca como muerta (./deadBoards.ts).
     */
    notFound?: boolean;
    /**
     * Solo en el board de un ATS: las ofertas abiertas de la cuenta (su externalId) que el board no publicó en esta
     * búsqueda, con la lista completa. Si en la búsqueda siguiente siguen faltando, se dan por cerradas.
     */
    missing?: string[];
}

export function emptySourceStats(): SourceStats {
    return { fetched: 0, fresh: 0, matchedRole: 0, passed: 0, rejected: 0, error: null };
}

/** "greenhouse" + "stripe" para las de ATS (el board es lo que va antes del primer ":" en externalId); board null para los agregadores. */
export function sourceOf(job: Pick<IngestedJob, "source" | "externalId">): { source: string; board: string | null } {
    if (!(ATS_SOURCES as readonly string[]).includes(job.source)) return { source: job.source, board: null };
    return { source: job.source, board: job.externalId.split(":")[0] || null };
}

const ORIGIN_LABELS: Record<string, string> = {
    ...SOURCE_LABELS,
    manual: "Cargadas a mano",
    agent: "Cargadas desde Claude",
};

/** Nombre para mostrar de un portal o del origen de una postulación. */
export function sourceLabel(source: string | null): string {
    if (source === null) return "Sin origen";
    return Object.hasOwn(ORIGIN_LABELS, source) ? ORIGIN_LABELS[source] : source;
}

/** Lo que la búsqueda registra de cada oferta que llegó. */
export interface IngestedOfferInput {
    /** Igual que JobApplication.externalId: "remotive:123", "greenhouse:stripe:456". */
    externalId: string;
    source: string;
    board: string | null;
    title: string;
    company: string | null;
    location: string | null;
    url: string;
    roleName: string | null;
    seniority: string | null;
    decision: OfferDecision;
    reason: string | null;
    score: number | null;
}
