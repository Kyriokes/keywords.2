// Cómo se muestra "Para seguir": qué va en cada parte y qué dice cada postulación. Puro: lo usan la página y el
// componente.
import { URGENCIES } from "./followUp";
import type { FollowUpItem, FollowUpItemState } from "./followUpQuery";

/** Cuántas postulaciones de cada lista viajan al navegador. Las demás aparecen a medida que se resuelven estas. */
export const FOLLOW_UP_LIST_SIZE = 100;

export interface FollowUpList {
    items: FollowUpItem[];
    /** Cuántas son en total, aunque no viajen todas. */
    total: number;
}

export interface FollowUpView {
    /** Las que conviene escribir hoy: urgentes y vencidas. */
    today: FollowUpList;
    /** Las que todavía no: solo cuántas son y cuándo toca la próxima, si a alguna le queda un mensaje por mandar. */
    waiting: { count: number; nextDueAt: string | null };
    /** Las que ya no conviene escribir. */
    cold: FollowUpList;
}

/**
 * Primero lo más urgente; después aquellas en las que la empresa hizo algo; y entre iguales, la que venció hace
 * menos, porque cuanto más vieja, menos sirve escribir.
 */
function compareFollowUps(a: FollowUpItem, b: FollowUpItem): number {
    return (
        URGENCIES.indexOf(a.state.urgency) - URGENCIES.indexOf(b.state.urgency) ||
        Number(b.state.lastFact !== null) - Number(a.state.lastFact !== null) ||
        // Las fechas ISO se ordenan como texto
        (b.state.dueAt ?? "").localeCompare(a.state.dueAt ?? "")
    );
}

/**
 * Las frías que se pueden cerrar juntas van primero, de la más vieja a la más nueva: si no, las recientes ocupan todo
 * lo que viaja y ninguna casilla llega a la pantalla. Las demás quedan como venían.
 */
function compareCold(a: FollowUpItem, b: FollowUpItem): number {
    return Number(b.closable) - Number(a.closable) || (a.closable ? a.appliedAt.localeCompare(b.appliedAt) : 0);
}

const toList = (items: FollowUpItem[], compare: (a: FollowUpItem, b: FollowUpItem) => number): FollowUpList => ({
    items: [...items].sort(compare).slice(0, FOLLOW_UP_LIST_SIZE),
    total: items.length,
});

export function groupFollowUps(items: FollowUpItem[]): FollowUpView {
    const waiting = items.filter(({ state }) => state.urgency === "WAITING");
    const dueDates = waiting.flatMap(({ state }) => state.dueAt ?? []).sort();
    return {
        today: toList(items.filter(({ state }) => state.urgency === "URGENT" || state.urgency === "OVERDUE"), compareFollowUps),
        waiting: { count: waiting.length, nextDueAt: dueDates[0] ?? null },
        cold: toList(items.filter(({ state }) => state.urgency === "COLD"), compareCold),
    };
}

const daysAgo = (days: number) => (days === 0 ? "hoy" : `hace ${days} ${days === 1 ? "día" : "días"}`);

/** Lo que dice cada postulación. La fecha de la entrevista es la de cuando se anotó, no la de cuando fue: no se dice. */
export function followUpText(state: FollowUpItemState): string {
    const written = state.count === 0 ? "" : state.count === 1 ? " Ya escribiste una vez." : ` Ya escribiste ${state.count} veces.`;
    if (state.lastFact === "INTERVIEW") {
        if (state.count === 0 && state.urgency !== "COLD") return "¿Ya tuviste la entrevista? Buen momento para agradecer.";
        return `En entrevista, sin novedades anotadas.${written}`;
    }
    if (state.lastFact === "REPLY") {
        const replied = `Te respondieron ${daysAgo(state.daysSinceFact ?? 0)}`;
        return state.count === 0 ? `${replied} y no anotaste que contestaste.` : `${replied}.${written}`;
    }
    return `Enviada ${daysAgo(state.daysSinceApplied)}, sin respuesta.${written}`;
}
