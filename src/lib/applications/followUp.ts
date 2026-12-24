// Cuándo conviene escribirle a la empresa después de postularse. La idea de la cadencia sale de career-ops
// (followup-cadence.mjs). Puro, sin Prisma: recibe la postulación con su historial y dice en qué anda.
// Solo calcula: nada se envía solo.

/** Los plazos, en días. */
export const CADENCE = { appliedFirst: 7, appliedNext: 7, appliedMax: 2, replyFirst: 1, replyNext: 3, interviewThanks: 1 } as const;

/** En orden: de lo que más apura a lo que menos. */
export const URGENCIES = ["URGENT", "OVERDUE", "WAITING", "COLD"] as const;
export type Urgency = (typeof URGENCIES)[number];

export interface FollowUpState {
    /** URGENT: la empresa respondió o hubo entrevista. OVERDUE: ya toca. WAITING: todavía no. COLD: no insistas. */
    urgency: Urgency;
    /** Seguimientos enviados desde el último hecho de la empresa (su respuesta o la entrevista), o desde el envío. */
    count: number;
    /** Desde cuándo toca escribir; con los dos ya enviados, cuándo se enfría. null si ya está fría. */
    dueAt: Date | null;
    daysSinceApplied: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

interface Plan {
    /** Días desde el hecho de la empresa (o desde el envío) hasta el primer mensaje. */
    first: number;
    /** Días entre un seguimiento y el siguiente. */
    next: number;
    /** Si el primer mensaje, una vez vencido, es urgente. */
    urgentFirst: boolean;
}

const PLANS = {
    silence: { first: CADENCE.appliedFirst, next: CADENCE.appliedNext, urgentFirst: false },
    reply: { first: CADENCE.replyFirst, next: CADENCE.replyNext, urgentFirst: true },
    // Después del agradecimiento se insiste con la misma frecuencia que sin respuesta
    interview: { first: CADENCE.interviewThanks, next: CADENCE.appliedNext, urgentFirst: true },
} satisfies Record<string, Plan>;

/**
 * En qué anda el seguimiento de una postulación, o null si no lleva: solo las enviadas sin respuesta todavía
 * (APPLIED) y las que están en entrevista, y con fecha de envío. Los días son períodos completos de 24 horas.
 */
export function followUpState(
    app: { status: string; appliedAt: Date | null; events: { type: string; status: string | null; occurredAt: Date }[] },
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
    const interviewEvent = latest(timesOf((event) => event.type === "STATUS" && event.status === "INTERVIEW"));
    const interviewAt = status !== "INTERVIEW" ? -Infinity : interviewEvent === -Infinity ? sent : interviewEvent;

    // Manda lo último que hizo la empresa
    const fact = Math.max(replyAt, interviewAt);
    const plan: Plan = fact === -Infinity ? PLANS.silence : fact === interviewAt ? PLANS.interview : PLANS.reply;
    const followUps = timesOf((event) => event.type === "FOLLOW_UP").filter((time) => time > fact);
    const count = followUps.length;

    const due = count === 0 ? (fact === -Infinity ? sent : fact) + plan.first * DAY_MS : latest(followUps) + plan.next * DAY_MS;
    const isDue = now.getTime() >= due;
    let urgency: Urgency = "WAITING";
    if (isDue) urgency = count >= CADENCE.appliedMax ? "COLD" : count === 0 && plan.urgentFirst ? "URGENT" : "OVERDUE";

    return {
        urgency,
        count,
        dueAt: urgency === "COLD" ? null : new Date(due),
        daysSinceApplied: Math.max(0, Math.floor((now.getTime() - sent) / DAY_MS)),
    };
}
