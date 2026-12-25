// Qué cambia en una postulación cuando el usuario confirma lo que le contestó la empresa. Puro: lo aplica el servidor
// y la pantalla lo usa para ofrecer solo lo que se puede.
import type { ApplicationStatusValue } from "@/lib/validation";
import { reachedInterview } from "./events";

/**
 * Las respuestas que se guardan. El acuse automático no está: no es una respuesta, y anotado marcaría la postulación
 * como urgente. OTHER es cualquier otra cosa que dijo la empresa.
 */
export const RECORDED_REPLIES = ["REJECTION", "INTERVIEW", "OFFER", "ACTION", "OTHER"] as const;
export type RecordedReply = (typeof RECORDED_REPLIES)[number];

export function isRecordedReply(value: unknown): value is RecordedReply {
    return (RECORDED_REPLIES as readonly unknown[]).includes(value);
}

/** Las enviadas que pueden recibir una respuesta. Una cerrada como "Sin respuesta" también: hay empresas que tardan. */
export const AWAITING_REPLY_STATUSES = ["APPLIED", "INTERVIEW", "NO_RESPONSE"] as const;

export function isAwaitingReply(status: string): boolean {
    return (AWAITING_REPLY_STATUSES as readonly string[]).includes(status);
}

/**
 * A qué estado pasa la postulación, o null si queda como está. Una "Sin respuesta" que recibe algo que no la cierra se
 * reabre, y si ya había llegado a entrevista vuelve ahí: pasarla a enviada la borraría de las estadísticas.
 */
export function replyTarget(
    reply: RecordedReply,
    app: { status: string; events: { type: string; status: string | null }[] }
): ApplicationStatusValue | null {
    if (reply === "REJECTION") return app.status === "REJECTED" ? null : "REJECTED";
    if (reply === "INTERVIEW") return app.status === "INTERVIEW" ? null : "INTERVIEW";
    if (app.status !== "NO_RESPONSE") return null;
    return reachedInterview(app) ? "INTERVIEW" : "APPLIED";
}
