// Cuándo conviene escribirle a la empresa después de postularse. La idea de la cadencia sale de career-ops
// (followup-cadence.mjs). Puro, sin Prisma: recibe la postulación con su historial y dice en qué anda.
// Solo calcula: nada se envía solo.

/**
 * Los plazos, en días. Los "overdue" y "cold" de cada caso son la edad del envío, la respuesta o la entrevista sin
 * ningún mensaje nuestro: desde ahí deja de ser urgente, y más adelante ya no vale la pena escribir. `followUpCold`
 * es la edad del primer mensaje cuando no hubo un segundo.
 */
export const CADENCE = {
    appliedFirst: 7,
    appliedNext: 7,
    appliedMax: 2,
    appliedCold: 30,
    replyFirst: 1,
    replyNext: 3,
    replyOverdue: 14,
    replyCold: 30,
    interviewThanks: 1,
    interviewOverdue: 7,
    interviewCold: 30,
    followUpCold: 30,
} as const;

/** En orden: de lo que más apura a lo que menos. */
export const URGENCIES = ["URGENT", "OVERDUE", "WAITING", "COLD"] as const;
export type Urgency = (typeof URGENCIES)[number];

/** Lo que hizo la empresa: contestó o llamó a entrevista. */
export type CompanyFact = "REPLY" | "INTERVIEW";

export interface FollowUpState {
    /** URGENT: hubo respuesta o entrevista hace poco. OVERDUE: ya toca. WAITING: todavía no. COLD: no insistas. */
    urgency: Urgency;
    /** Seguimientos enviados desde el último hecho de la empresa (su respuesta o la entrevista), o desde el envío. */
    count: number;
    /** Cuándo toca escribir el próximo mensaje. null si no queda ninguno por mandar o si ya está fría. */
    dueAt: Date | null;
    daysSinceApplied: number;
    /** Lo último que hizo la empresa, desde donde se mide todo; null si todavía no hubo nada. */
    lastFact: CompanyFact | null;
    /** Días desde `lastFact`; null si no hubo nada, si la fecha de la entrevista no se observó o si todavía no fue. */
    daysSinceFact: number | null;
    /** Cuándo es o fue la entrevista, si es `lastFact` y el usuario cargó la fecha: sin ella solo se sabe cuándo la anotó. */
    interviewAt: Date | null;
}

/** Para cerrar de a varias: las que llevan más de estos días sin ningún movimiento. */
export const CLOSE_AFTER_DAYS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Los estados que llevan seguimiento: enviadas que siguen abiertas. */
export const FOLLOW_UP_STATUSES = ["APPLIED", "INTERVIEW"] as const;

export function isFollowUpStatus(status: string): status is (typeof FOLLOW_UP_STATUSES)[number] {
    return (FOLLOW_UP_STATUSES as readonly string[]).includes(status);
}

/**
 * Cuándo se envió. En una de antes de que se guardara `appliedAt` puede faltar: ahí vale la fecha con la que se cargó,
 * que es la que toma una nueva al crearse.
 */
export const sentDate = ({ appliedAt, date }: { appliedAt: Date | null; date: Date }): Date => appliedAt ?? date;

interface Plan {
    /** Días desde el hecho de la empresa (o desde el envío) hasta el primer mensaje. */
    first: number;
    /** Días entre un seguimiento y el siguiente. */
    next: number;
    /** Sin ningún mensaje todavía: vencido, es urgente mientras el hecho tenga menos de estos días. */
    urgentBefore: number;
    /** Sin ningún mensaje todavía: desde estos días está frío. */
    coldFrom: number;
}

const PLANS = {
    // Sin respuesta nunca es urgente
    silence: { first: CADENCE.appliedFirst, next: CADENCE.appliedNext, urgentBefore: 0, coldFrom: CADENCE.appliedCold },
    reply: { first: CADENCE.replyFirst, next: CADENCE.replyNext, urgentBefore: CADENCE.replyOverdue, coldFrom: CADENCE.replyCold },
    // Después del agradecimiento se insiste con la misma frecuencia que sin respuesta
    interview: { first: CADENCE.interviewThanks, next: CADENCE.appliedNext, urgentBefore: CADENCE.interviewOverdue, coldFrom: CADENCE.interviewCold },
    // Sin fecha observada de la entrevista (historial reconstruido o respaldo restaurado) no se apura a nadie
    undatedInterview: { first: CADENCE.interviewThanks, next: CADENCE.appliedNext, urgentBefore: 0, coldFrom: CADENCE.interviewCold },
} satisfies Record<string, Plan>;

/**
 * En qué anda el seguimiento de una postulación, o null si no lleva: solo las enviadas sin respuesta todavía
 * (APPLIED) y las que están en entrevista, y con fecha de envío. Los días son períodos completos de 24 horas.
 * Con entrevistas cargadas vale la fecha de la última en lugar de cuándo se anotó: hasta que pase no hay nada que
 * agradecer. Si la postulación no está en entrevista no cuentan: volverla a enviada es corregir una por error. Y si la
 * empresa volvió a llamar, las de la vez anterior tampoco (`isPrevious`).
 */
export function followUpState(
    app: {
        status: string;
        appliedAt: Date | null;
        events: { type: string; status: string | null; occurredAt: Date; approximate: boolean }[];
        interviews?: { startsAt: Date; createdAt: Date }[];
    },
    now: Date
): FollowUpState | null {
    const { status, appliedAt } = app;
    if (!isFollowUpStatus(status) || !appliedAt) return null;
    const sent = appliedAt.getTime();
    // Lo anterior al envío no cuenta. Se compara por día: un envío cargado con fecha queda a las 12:00 UTC, y lo
    // que se anota ese mismo día a la mañana es posterior aunque la hora diga lo contrario
    const sentDay = Math.floor(sent / DAY_MS) * DAY_MS;
    const events = app.events.filter((event) => event.occurredAt.getTime() >= sentDay);
    const latest = (times: number[]) => times.reduce((max, time) => Math.max(max, time), -Infinity);
    const timesOf = (matches: (event: (typeof events)[number]) => boolean) => events.filter(matches).map((event) => event.occurredAt.getTime());

    const replyAt = latest(timesOf((event) => event.type === "REPLY"));
    const isInterview = (event: (typeof events)[number]) => event.type === "STATUS" && event.status === "INTERVIEW";
    const interviewEvent = latest(timesOf(isInterview));
    const calledAt = latest(calls(events));
    const isPrevious = ({ startsAt, createdAt }: { startsAt: Date; createdAt: Date }) => createdAt.getTime() < calledAt && startsAt.getTime() < calledAt;
    const loadedAt = latest((app.interviews ?? []).filter((interview) => !isPrevious(interview)).map(({ startsAt }) => startsAt.getTime()));
    const isLoaded = loadedAt !== -Infinity;
    const notedAt = interviewEvent === -Infinity ? sent : interviewEvent;
    const interviewAt = status !== "INTERVIEW" ? -Infinity : isLoaded ? loadedAt : notedAt;
    const observed = isLoaded || events.some((event) => isInterview(event) && !event.approximate && event.occurredAt.getTime() === interviewEvent);

    // Manda lo último que hizo la empresa
    const fact = Math.max(replyAt, interviewAt);
    const lastFact: CompanyFact | null = fact === -Infinity ? null : fact === interviewAt ? "INTERVIEW" : "REPLY";
    const undated = lastFact === "INTERVIEW" && !observed;
    const plan: Plan =
        lastFact === null ? PLANS.silence : lastFact === "REPLY" ? PLANS.reply : undated ? PLANS.undatedInterview : PLANS.interview;
    const followUps = timesOf((event) => event.type === "FOLLOW_UP").filter((time) => time > fact);
    const count = followUps.length;

    // Se mide desde el último mensaje nuestro o, si no hubo ninguno, desde lo que hizo la empresa (o el envío)
    const since = count > 0 ? latest(followUps) : lastFact === null ? sent : fact;
    const age = (now.getTime() - since) / DAY_MS;
    const due = since + (count === 0 ? plan.first : plan.next) * DAY_MS;
    const exhausted = count >= CADENCE.appliedMax;
    let urgency: Urgency = "WAITING";
    if (now.getTime() >= due) {
        if (exhausted || age >= (count === 0 ? plan.coldFrom : CADENCE.followUpCold)) urgency = "COLD";
        else urgency = count === 0 && age < plan.urgentBefore ? "URGENT" : "OVERDUE";
    }

    return {
        urgency,
        count,
        dueAt: exhausted || urgency === "COLD" ? null : new Date(due),
        daysSinceApplied: daysBetween(sent, now),
        lastFact,
        daysSinceFact: lastFact === null || undated || fact > now.getTime() ? null : daysBetween(fact, now),
        interviewAt: lastFact === "INTERVIEW" && isLoaded ? new Date(loadedAt) : null,
    };
}

/** Si tiene una entrevista cargada que todavía no fue: hasta entonces no hay nada que escribirle a la empresa. */
export function isBeforeInterview({ interviewAt }: Pick<FollowUpState, "interviewAt">, now: Date): boolean {
    return interviewAt !== null && interviewAt.getTime() > now.getTime();
}

/**
 * Cuándo pasó a entrevista desde otro estado, sin los pasos que no se observaron. Volver de "Sin respuesta" cuenta
 * siempre: que la empresa llame otra vez y corregir una cerrada por error dejan el mismo historial, y es peor tapar un
 * llamado nuevo que proponer de más un agradecimiento.
 */
function calls(events: { type: string; status: string | null; occurredAt: Date; approximate: boolean }[]): number[] {
    const steps = events.filter(({ type }) => type === "STATUS").sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
    return steps
        .filter((step, index) => step.status === "INTERVIEW" && !step.approximate && steps[index - 1]?.status !== "INTERVIEW")
        .map(({ occurredAt }) => occurredAt.getTime());
}

/** Períodos completos de 24 horas desde `from`, nunca negativos. */
function daysBetween(from: number, now: Date): number {
    return Math.max(0, Math.floor((now.getTime() - from) / DAY_MS));
}

/**
 * Si se puede cerrar junto con otras como "Sin respuesta": enviada, y con más de CLOSE_AFTER_DAYS días desde el
 * último movimiento (el envío o cualquier cosa del historial). De a una el usuario cierra la que quiera.
 */
export function canCloseWithoutReply(
    app: { status: string; appliedAt: Date | null; events: { occurredAt: Date }[] },
    now: Date
): boolean {
    if (app.status !== "APPLIED" || !app.appliedAt) return false;
    const lastMovement = app.events.reduce((max, event) => Math.max(max, event.occurredAt.getTime()), app.appliedAt.getTime());
    return now.getTime() - lastMovement > CLOSE_AFTER_DAYS * DAY_MS;
}
