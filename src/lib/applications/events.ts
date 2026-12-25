// Historial de una postulación: qué pasó, cuándo y quién lo anotó. El estado solo dice cómo está hoy; las
// estadísticas necesitan saber por dónde pasó. Sin "server-only" ni el cliente de Prisma: quien escribe pasa su `tx`.
import type { Prisma } from "@prisma/client";
import type { ApplicationStatusValue } from "@/lib/validation";

/** STATUS: cambió de estado. FOLLOW_UP y REPLY: seguimiento enviado y respuesta recibida. */
export const EVENT_TYPES = ["STATUS", "FOLLOW_UP", "REPLY"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export type EventActor = "USER" | "AGENT" | "SYSTEM";

/** Desde dónde anota el usuario lo que pasó después de enviar: la web, o el chat con un agente. */
export type NoteActor = Exclude<EventActor, "SYSTEM">;

/** Los pasos que quedan en el historial. Los de la cola (aprobar, descartar, guardar) no se anotan. */
const RECORDED_STATUSES: readonly ApplicationStatusValue[] = ["APPLIED", "INTERVIEW", "REJECTED", "NO_RESPONSE"];

/** Orden en que se lee el historial; el id desempata lo anotado en el mismo milisegundo. */
export const EVENT_ORDER: Prisma.ApplicationEventOrderByWithRelationInput[] = [
    { occurredAt: "asc" },
    { createdAt: "asc" },
    { id: "asc" },
];

/**
 * Anota que la postulación pasó a `to`, si es un estado que se registra (si no, no hace nada). Va con el `tx`
 * de la escritura que cambia el estado: se guardan las dos cosas o ninguna. Sin `at`, la fecha es la de ahora;
 * `approximate` es para una fecha que no se observó.
 */
export async function recordStatusEvent(
    tx: Prisma.TransactionClient,
    applicationId: string,
    to: ApplicationStatusValue,
    actor: EventActor,
    at?: Date,
    opts: { approximate?: boolean } = {}
): Promise<void> {
    if (!RECORDED_STATUSES.includes(to)) return;
    const type: EventType = "STATUS";
    await tx.applicationEvent.create({
        data: { applicationId, type, status: to, actor, approximate: opts.approximate ?? false, occurredAt: at },
    });
}

/**
 * Si la postulación llegó a entrevista, aunque después la hayan rechazado. `events` va en orden cronológico
 * (EVENT_ORDER). Volver a APPLIED es la forma de corregir una entrevista marcada por error, así que borra lo
 * anterior; un rechazo no.
 */
export function reachedInterview(app: { status: string; events: { type: string; status: string | null }[] }): boolean {
    if (app.status === "INTERVIEW") return true;
    let reached = false;
    for (const event of app.events) {
        if (event.type !== "STATUS") continue;
        if (event.status === "INTERVIEW") reached = true;
        else if (event.status === "APPLIED") reached = false;
    }
    return reached;
}
