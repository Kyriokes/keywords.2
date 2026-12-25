// Cómo se muestra "Para seguir": qué va en cada parte y qué dice cada postulación. Puro: lo usan la página y el
// componente.
import { describeInstant, formatDay } from "@/lib/zonedTime";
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
    /** Las que la empresa contestó hace menos de un día y el usuario no: todavía no apuran, pero ya puede haber escrito. */
    replied: FollowUpList;
    /** Las que esperan una entrevista con fecha cargada, de la más cercana a la más lejana. */
    interviews: FollowUpList;
    /** Las demás que todavía no: solo cuántas son y cuándo toca la próxima, si a alguna le queda un mensaje por mandar. */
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

const isForToday = ({ state }: FollowUpItem) => state.urgency === "URGENT" || state.urgency === "OVERDUE";
const isCold = ({ state }: FollowUpItem) => state.urgency === "COLD";
/** Si espera una entrevista cargada, o que pase el día para agradecerla. Una ya agradecida espera como las demás. */
export const hasInterviewAhead = ({ state }: FollowUpItem) => state.urgency === "WAITING" && state.interviewAt !== null && state.count === 0;

const isJustReplied = ({ state }: FollowUpItem) => state.urgency === "WAITING" && state.lastFact === "REPLY" && state.count === 0;

/** Si se ofrece "Ya escribí": cuando toca, y también antes si la empresa ya contestó o la entrevista ya empezó. */
export function canNoteFollowUp({ urgency, lastFact, interviewAt }: FollowUpItemState, now: Date | undefined): boolean {
    if (urgency !== "WAITING" || lastFact === "REPLY") return true;
    return interviewAt !== null && now !== undefined && Date.parse(interviewAt) <= now.getTime();
}

export function groupFollowUps(items: FollowUpItem[]): FollowUpView {
    const waiting = items.filter((item) => item.state.urgency === "WAITING" && !hasInterviewAhead(item) && !isJustReplied(item));
    const dueDates = waiting.flatMap(({ state }) => state.dueAt ?? []).sort();
    return {
        today: toList(items.filter(isForToday), compareFollowUps),
        replied: toList(items.filter(isJustReplied), compareFollowUps),
        interviews: toList(items.filter(hasInterviewAhead), (a, b) => (a.state.interviewAt ?? "").localeCompare(b.state.interviewAt ?? "")),
        waiting: { count: waiting.length, nextDueAt: dueDates[0] ?? null },
        cold: toList(items.filter(isCold), compareCold),
    };
}

const compareText = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b));

/**
 * Todas en una sola lista: las de hoy, las que esperan una entrevista, las demás que esperan (por cuándo toca escribir)
 * y, si se piden, las frías.
 */
export function orderFollowUps(items: FollowUpItem[], includeCold: boolean): FollowUpItem[] {
    const of = (matches: (item: FollowUpItem) => boolean, compare: (a: FollowUpItem, b: FollowUpItem) => number) => items.filter(matches).sort(compare);
    return [
        ...of(isForToday, compareFollowUps),
        ...of(hasInterviewAhead, (a, b) => compareText(a.state.interviewAt, b.state.interviewAt)),
        ...of((item) => item.state.urgency === "WAITING" && !hasInterviewAhead(item), (a, b) => compareText(a.state.dueAt, b.state.dueAt)),
        ...(includeCold ? of(isCold, compareCold) : []),
    ];
}

const daysAgo = (days: number) => (days === 0 ? "hoy" : `hace ${days} ${days === 1 ? "día" : "días"}`);

/**
 * Lo que dice cada postulación. La fecha de la entrevista se dice solo si el usuario la cargó: si no, la que hay es la
 * de cuando se anotó. `clock` es la zona de quien mira; en el servidor no se sabe, y ahí el texto va sin fecha.
 */
export function followUpText(state: FollowUpItemState, clock?: { timeZone: string; now: Date }): string {
    const written = state.count === 0 ? "" : state.count === 1 ? " Ya escribiste una vez." : ` Ya escribiste ${state.count} veces.`;
    if (state.interviewAt !== null && state.count === 0 && state.urgency !== "COLD") {
        const at = new Date(state.interviewAt);
        if (state.urgency === "WAITING") {
            return clock ? `Entrevista el ${describeInstant(at, clock.timeZone, clock.timeZone, clock.now).here}.` : "Tenés una entrevista cargada.";
        }
        return `${clock ? `La entrevista fue el ${formatDay(at, clock.timeZone, clock.now)}` : "Ya pasó la entrevista"}. Buen momento para agradecer.`;
    }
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
