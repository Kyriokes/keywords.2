// Cuándo conviene escribirle a la empresa después de postularse. La idea de la cadencia sale de career-ops
// (followup-cadence.mjs). Puro, sin Prisma: recibe la postulación con su historial y dice en qué anda.
// Solo calcula: nada se envía solo.

/**
 * Los plazos, en días. Los "overdue" y "cold" son la edad de una respuesta o una entrevista sin ningún mensaje
 * nuestro: desde ahí deja de ser urgente, y más adelante ya no vale la pena escribir.
 */
export const CADENCE = {
    appliedFirst: 7,
    appliedNext: 7,
    appliedMax: 2,
    replyFirst: 1,
    replyNext: 3,
    replyOverdue: 14,
    replyCold: 30,
    interviewThanks: 1,
    interviewOverdue: 7,
    interviewCold: 30,
} as const;

/** En orden: de lo que más apura a lo que menos. */
export const URGENCIES = ["URGENT", "OVERDUE", "WAITING", "COLD"] as const;
export type Urgency = (typeof URGENCIES)[number];

export interface FollowUpState {
    /** URGENT: hubo respuesta o entrevista hace poco. OVERDUE: ya toca. WAITING: todavía no. COLD: no insistas. */
    urgency: Urgency;
    /** Seguimientos enviados desde el último hecho de la empresa (su respuesta o la entrevista), o desde el envío. */
    count: number;
    /** Cuándo toca escribir el próximo mensaje. null si no queda ninguno por mandar o si ya está fría. */
    dueAt: Date | null;
    daysSinceApplied: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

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
    // Sin respuesta nunca es urgente, y el primer mensaje no caduca: se enfría recién con los dos enviados
    silence: { first: CADENCE.appliedFirst, next: CADENCE.appliedNext, urgentBefore: 0, coldFrom: Infinity },
    reply: { first: CADENCE.replyFirst, next: CADENCE.replyNext, urgentBefore: CADENCE.replyOverdue, coldFrom: CADENCE.replyCold },
    // Después del agradecimiento se insiste con la misma frecuencia que sin respuesta
    interview: { first: CADENCE.interviewThanks, next: CADENCE.appliedNext, urgentBefore: CADENCE.interviewOverdue, coldFrom: CADENCE.interviewCold },
    // Sin fecha observada de la entrevista (historial reconstruido o respaldo restaurado) no se apura a nadie
    undatedInterview: { first: CADENCE.interviewThanks, next: CADENCE.appliedNext, urgentBefore: 0, coldFrom: CADENCE.interviewCold },
} satisfies Record<string, Plan>;

/**
 * En qué anda el seguimiento de una postulación, o null si no lleva: solo las enviadas sin respuesta todavía
 * (APPLIED) y las que están en entrevista, y con fecha de envío. Los días son períodos completos de 24 horas.
 */
export function followUpState(
    app: {
        status: string;
        appliedAt: Date | null;
        events: { type: string; status: string | null; occurredAt: Date; approximate: boolean }[];
    },
    now: Date
): FollowUpState | null {
    const { status, appliedAt } = app;
    if ((status !== "APPLIED" && status !== "INTERVIEW") || !appliedAt) return null;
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
    const interviewAt = status !== "INTERVIEW" ? -Infinity : interviewEvent === -Infinity ? sent : interviewEvent;
    const observed = events.some((event) => isInterview(event) && !event.approximate && event.occurredAt.getTime() === interviewEvent);

    // Manda lo último que hizo la empresa
    const fact = Math.max(replyAt, interviewAt);
    const plan: Plan =
        fact === -Infinity ? PLANS.silence : fact !== interviewAt ? PLANS.reply : observed ? PLANS.interview : PLANS.undatedInterview;
    const followUps = timesOf((event) => event.type === "FOLLOW_UP").filter((time) => time > fact);
    const count = followUps.length;

    const due = count === 0 ? (fact === -Infinity ? sent : fact) + plan.first * DAY_MS : latest(followUps) + plan.next * DAY_MS;
    const exhausted = count >= CADENCE.appliedMax;
    // Los días que lleva sin contestar; solo pesan mientras no se haya mandado nada
    const age = count === 0 && fact !== -Infinity ? (now.getTime() - fact) / DAY_MS : null;
    let urgency: Urgency = "WAITING";
    if (now.getTime() >= due) {
        if (exhausted || (age !== null && age >= plan.coldFrom)) urgency = "COLD";
        else urgency = age !== null && age < plan.urgentBefore ? "URGENT" : "OVERDUE";
    }

    return {
        urgency,
        count,
        dueAt: exhausted || urgency === "COLD" ? null : new Date(due),
        daysSinceApplied: Math.max(0, Math.floor((now.getTime() - sent) / DAY_MS)),
    };
}
