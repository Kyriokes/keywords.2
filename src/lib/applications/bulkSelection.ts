import type { GuardKind } from "@/lib/ingest/postingGuard";

// Qué ofertas entran en "aprobar todas las de match ≥ X" y qué se le dice al usuario antes de confirmar.
// Sin Prisma ni "server-only": lo usan el componente de la cola y la acción del servidor.

/** Cuántas ofertas pendientes muestra la cola de una vez; aprobar por match nunca abarca más que eso. */
export const QUEUE_PAGE_SIZE = 200;

const MAX_ID_LENGTH = 100;

export interface BulkCandidate {
    id: string;
    status: string;
    score: number | null;
    applyMode: string | null;
    /** Lo que se encontró en el aviso (offerWarnings). */
    postingWarnings: readonly GuardKind[];
}

export interface BulkSelection {
    /** Las ofertas que el usuario ve y que se van a aprobar. */
    ids: string[];
    /** De esas, las que completa el agente (formulario externo). */
    byAgent: number;
    /** Las demás: quedan aprobadas, pero las envía el usuario. */
    manual: number;
    /** De todas, las que traen o traían escondido texto dirigido a una IA. */
    forAi: number;
}

/** Las ofertas por aprobar, de las que se ven, con match igual o mayor al pedido. */
export function selectBulkApproval(items: BulkCandidate[], minScore: number): BulkSelection {
    const matching = items.filter((item) => item.status === "READY" && item.score !== null && item.score >= minScore);
    // El agente solo toma de la cola las de formulario externo: cualquier otro modo es envío manual
    const byAgent = matching.filter((item) => item.applyMode === "EXTERNAL_FORM").length;
    const forAi = matching.filter(({ postingWarnings }) => postingWarnings.includes("INSTRUCTION") || postingWarnings.includes("HIDDEN_HTML")).length;
    return { ids: matching.map((item) => item.id), byAgent, manual: matching.length - byAgent, forAi };
}

/** Lo que dice el diálogo de confirmación: qué se aprueba, quién envía cada parte y cuántas conviene mirar antes. */
export function bulkApprovalDescription(minScore: number, selection: BulkSelection): string {
    const { ids, forAi } = selection;
    const summary = whoSends(minScore, selection);
    if (forAi === 0) return summary;
    const count = ids.length === 1 ? "Trae" : forAi === 1 ? "1 trae" : `${forAi} traen`;
    return `${summary} ${count} texto dirigido a una IA: está marcado en la tarjeta.`;
}

function whoSends(minScore: number, selection: BulkSelection): string {
    const total = selection.ids.length;
    const one = total === 1;
    const intro = one ? `Es la que tiene match de ${minScore}% o más.` : `Son las que tienen match de ${minScore}% o más.`;
    if (selection.manual === 0) return `${intro} ${one ? "Claude la completa" : `Claude completa las ${total}`}.`;
    if (selection.byAgent === 0) {
        return `${intro} ${one ? "Es de envío manual: queda aprobada, pero la enviás vos" : `Las ${total} son de envío manual: quedan aprobadas, pero las enviás vos`}.`;
    }
    const manual =
        selection.manual === 1
            ? "1 es de envío manual: queda aprobada, pero la enviás vos"
            : `${selection.manual} son de envío manual: quedan aprobadas, pero las enviás vos`;
    return `${intro} Claude completa ${selection.byAgent}; ${manual}.`;
}

/**
 * Los ids que manda el navegador al aprobar por match o al cerrar de a varias: una lista no vacía, de textos cortos
 * y no más larga que lo que la cola muestra. Devuelve los ids sin repetir, o null si el pedido no tiene esa forma.
 */
export function parseBulkApprovalIds(value: unknown): string[] | null {
    if (!Array.isArray(value) || value.length === 0 || value.length > QUEUE_PAGE_SIZE) return null;
    const isId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= MAX_ID_LENGTH;
    return value.every(isId) ? Array.from(new Set(value)) : null;
}
