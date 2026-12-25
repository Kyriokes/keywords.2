// Las notas de una oferta que entra a la cola: lo que hace falta leer para decidir sin abrirla.

const DAY_MS = 24 * 60 * 60 * 1000;

/** "publicada hoy", "publicada ayer", "publicada hace 3 días"; undefined si no se sabe la fecha. */
export function publishedAgo(publishedAt: string | undefined, now: Date = new Date()): string | undefined {
    if (!publishedAt) return undefined;
    const time = Date.parse(publishedAt);
    if (!Number.isFinite(time)) return undefined;
    const days = Math.max(0, Math.floor((now.getTime() - time) / DAY_MS));
    if (days === 0) return "publicada hoy";
    if (days === 1) return "publicada ayer";
    return `publicada hace ${days} días`;
}

/** Cuántas tecnologías que faltan se nombran en las notas, de cada clase. */
const MAX_MISSING = 3;

export interface NotesInput {
    /** Resumen de la elegibilidad: "Remoto · Senior · pide 4 años". */
    summary: string;
    publishedAt?: string;
    score: number;
    /** Tecnologías del stack de la oferta que no están en el CV, de más a menos mencionadas: las que exige, si el aviso lo separa. */
    missing: string[];
    /** Solo si el aviso separa lo que exige de lo que desea: las que faltan y desea, y las que nombra sin decir cuál es cuál. */
    missingUnrequired?: { preferred: string[]; other: string[] };
    warnings: string[];
}

/** "falta: Go, Kafka, Redis y 4 más"; undefined si no hay ninguna. */
function listed(label: string, names: string[], countRest: boolean): string | undefined {
    if (names.length === 0) return undefined;
    const rest = names.length - MAX_MISSING;
    return `${label}: ${names.slice(0, MAX_MISSING).join(", ")}${countRest && rest > 0 ? ` y ${rest} más` : ""}`;
}

/** "Remoto · publicada hace 2 días · match 58% · falta: Go, Kafka · deseable: Redis · también nombra: PHP · menciona viajes". */
export function buildNotes(input: NotesInput, now: Date = new Date()): string {
    const { missingUnrequired: unrequired } = input;
    return [
        input.summary,
        publishedAgo(input.publishedAt, now),
        `match ${input.score}%`,
        listed("falta", input.missing, unrequired !== undefined),
        ...(unrequired ? [listed("deseable", unrequired.preferred, true), listed("también nombra", unrequired.other, true)] : []),
        ...input.warnings,
    ]
        .filter(Boolean)
        .join(" · ");
}

/** La frase del resumen de la búsqueda sobre las ofertas cerradas; va siempre al final. */
export function closedNote(closed: number): string {
    if (closed === 0) return "";
    return closed === 1
        ? " 1 oferta que seguías ya no está publicada y se descartó."
        : ` ${closed} ofertas que seguías ya no están publicadas y se descartaron.`;
}

/** El resumen de una búsqueda que contaba `closed` cerradas, con `more` que se cerraron después. */
export const withMoreClosed = (summary: string, closed: number, more: number) =>
    summary.slice(0, summary.length - closedNote(closed).length) + closedNote(closed + more);
