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
    /** Tecnologías del stack de la oferta que no están en el CV, de más a menos mencionadas. */
    missing: string[];
    /** Lo mismo con las que el aviso solo desea. */
    missingPreferred?: string[];
    warnings: string[];
}

const listed = (label: string, names: string[] = []) => (names.length ? `${label}: ${names.slice(0, MAX_MISSING).join(", ")}` : undefined);

/** "Remoto · publicada hace 2 días · match 58% · falta: Go, Kafka · deseable: Redis · menciona viajes". */
export function buildNotes(input: NotesInput, now: Date = new Date()): string {
    return [
        input.summary,
        publishedAgo(input.publishedAt, now),
        `match ${input.score}%`,
        listed("falta", input.missing),
        listed("deseable", input.missingPreferred),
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
