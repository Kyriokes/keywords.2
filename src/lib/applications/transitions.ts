// Qué cambios de estado de una postulación se permiten y qué más se escribe con cada uno.
// Sin Prisma ni "server-only": el servidor lo aplica y los componentes lo usan para ofrecer solo lo permitido.
import type { ActionResult, ApplicationStatusValue } from "@/lib/validation";
import type { ApprovalOrigin } from "./status";

/** Rechazos que significan que la postulación ya no está como la veía el usuario. */
const STALE_CODES: readonly string[] = ["NOT_FOUND", "INVALID_STATUS", "INVALID_TRANSITION", "CONFLICT", "NOTE_NOT_SAVED", "NOT_DUE", "INTERVIEW_LOADED"];

/** Si hay que volver a pedir las listas después de una acción: porque cambió algo, o porque ya había cambiado antes. */
export function needsRefresh(result: ActionResult<unknown>): boolean {
    return result.ok || STALE_CODES.includes(result.code);
}

type TransitionTable = Record<ApplicationStatusValue, readonly ApplicationStatusValue[]>;

/**
 * Lo que el usuario puede hacer desde la web (botones de la cola y selector del historial).
 *
 *   Sin enviar                                        Enviadas
 *   READY      -> APPROVED, SKIPPED, SAVED, APPLIED   APPLIED     -> INTERVIEW, REJECTED,
 *   APPROVED   -> READY, SKIPPED, SAVED, APPLIED                     NO_RESPONSE, SAVED
 *   NEEDS_USER -> APPLIED, APPROVED, READY,           INTERVIEW   -> APPLIED, REJECTED, NO_RESPONSE
 *                 SKIPPED, SAVED                      REJECTED    -> APPLIED, INTERVIEW
 *   SAVED      -> READY, APPROVED, APPLIED, SKIPPED   NO_RESPONSE -> APPLIED, INTERVIEW, REJECTED
 *   SKIPPED    -> READY, SAVED, APPLIED
 *
 * Lo que ya se envió (APPLIED, INTERVIEW, REJECTED, NO_RESPONSE) nunca vuelve a READY ni a APPROVED, porque entraría otra
 * vez en la tanda que completa el agente y se postularía dos veces. Si se marcó enviada por error, puede pasar
 * de APPLIED a SAVED sin perder carta, respuestas ni notas; la fecha de envío queda puesta y es la que impide
 * el rodeo por SAVED o SKIPPED hacia la cola (`canUserTransition`).
 */
const USER_TRANSITIONS: TransitionTable = {
    READY: ["APPROVED", "SKIPPED", "SAVED", "APPLIED"],
    APPROVED: ["READY", "SKIPPED", "SAVED", "APPLIED"],
    NEEDS_USER: ["APPLIED", "APPROVED", "READY", "SKIPPED", "SAVED"],
    SAVED: ["READY", "APPROVED", "APPLIED", "SKIPPED"],
    SKIPPED: ["READY", "SAVED", "APPLIED"],
    APPLIED: ["INTERVIEW", "REJECTED", "NO_RESPONSE", "SAVED"],
    INTERVIEW: ["APPLIED", "REJECTED", "NO_RESPONSE"],
    REJECTED: ["APPLIED", "INTERVIEW"],
    NO_RESPONSE: ["APPLIED", "INTERVIEW", "REJECTED"],
};

/**
 * Lo que el agente puede registrar con record_result. Solo cierra ofertas que estaban en la cola: enviada o
 * trabada únicamente si estaba aprobada (o trabada después de aprobarse), así ninguna llega a enviada sin una
 * aprobación dando un rodeo por NEEDS_USER; descartada desde cualquier estado de la cola. Repetir NEEDS_USER
 * vale: suma notas a una que sigue trabada. Nunca toca lo enviado, lo guardado ni lo descartado, y nunca
 * aprueba ni devuelve a la cola (eso es review_offers).
 */
const AGENT_RESULT_TRANSITIONS: TransitionTable = {
    READY: ["SKIPPED"],
    APPROVED: ["APPLIED", "NEEDS_USER", "SKIPPED"],
    NEEDS_USER: ["APPLIED", "NEEDS_USER", "SKIPPED"],
    SAVED: [],
    SKIPPED: [],
    APPLIED: [],
    INTERVIEW: [],
    REJECTED: [],
    NO_RESPONSE: [],
};

/**
 * Lo que el agente puede cambiar con record_reply, cuando el usuario le cuenta qué contestó la empresa. Va aparte de
 * AGENT_RESULT_TRANSITIONS para que record_result siga sin tocar lo enviado. Una "Sin respuesta" vuelve a enviada
 * solo con una respuesta que no es entrevista ni rechazo: qué estado trae cada una lo dice `replyTarget`, igual que en
 * la web. No corrige una rechazada: eso lo hace el usuario en la web.
 */
export const AGENT_REPLY_TRANSITIONS: TransitionTable = {
    READY: [],
    APPROVED: [],
    NEEDS_USER: [],
    SAVED: [],
    SKIPPED: [],
    APPLIED: ["INTERVIEW", "REJECTED"],
    INTERVIEW: ["REJECTED"],
    REJECTED: [],
    NO_RESPONSE: ["APPLIED", "INTERVIEW", "REJECTED"],
};

/** Quién pide el cambio: el usuario en la web, o el agente al registrar un resultado o una respuesta de la empresa. */
export type TransitionActor = "USER" | "AGENT" | "AGENT_REPLY";

const TABLES: Record<TransitionActor, TransitionTable> = {
    USER: USER_TRANSITIONS,
    AGENT: AGENT_RESULT_TRANSITIONS,
    AGENT_REPLY: AGENT_REPLY_TRANSITIONS,
};

const isKnown = (table: TransitionTable, status: string): status is ApplicationStatusValue => Object.hasOwn(table, status);

/** Estados a los que `actor` puede pasar una postulación que está en `from`. */
export function allowedTargets(actor: TransitionActor, from: string): readonly ApplicationStatusValue[] {
    const table = TABLES[actor];
    return isKnown(table, from) ? table[from] : [];
}

/** Estados desde los que `actor` puede llevar una postulación a `to`. */
export function allowedSources(actor: TransitionActor, to: ApplicationStatusValue): ApplicationStatusValue[] {
    const table = TABLES[actor];
    return (Object.keys(table) as ApplicationStatusValue[]).filter((from) => table[from].includes(to));
}

export function canTransition(actor: TransitionActor, from: string, to: ApplicationStatusValue): boolean {
    return allowedTargets(actor, from).includes(to);
}

/** Estados de una postulación que ya se envió: entre ellos solo cambia la respuesta de la empresa. */
export const SENT_STATUSES: readonly string[] = ["APPLIED", "INTERVIEW", "REJECTED", "NO_RESPONSE"];

/** Si el estado es de una postulación enviada (APPLIED, INTERVIEW, REJECTED o NO_RESPONSE). */
export function isSentStatus(status: string): boolean {
    return SENT_STATUSES.includes(status);
}

/** Si la postulación ya se envió alguna vez: está en un estado de enviada o tiene fecha de envío. */
export function wasSent(row: { status: string; appliedAt: Date | null }): boolean {
    return isSentStatus(row.status) || row.appliedAt !== null;
}

/**
 * Si el usuario puede pasar la postulación a `to`. Además de la tabla, mira la fecha de envío: una que se
 * envió y se pasó a guardada (o de ahí a descartada) no vuelve a la cola ni a aprobada.
 */
export function canUserTransition(row: { status: string; appliedAt: Date | null }, to: ApplicationStatusValue): boolean {
    if ((to === "READY" || to === "APPROVED") && wasSent(row)) return false;
    return canTransition("USER", row.status, to);
}

/** Lo que se escribe junto con el estado nuevo. Las columnas que no aparecen no se tocan. */
export interface TransitionPatch {
    status: ApplicationStatusValue;
    appliedAt?: Date | null;
    skipReason?: null;
    skipDetail?: null;
    approvedBy?: ApprovalOrigin | null;
    linkMissedAt?: null;
}

/**
 * Efectos de pasar una postulación a `to`, para escribirlos en la misma operación que el estado:
 * - enviada: la fecha de envío se pone solo si faltaba (la primera es la que vale) y si recién ahora se envía:
 *   corregir una entrevista o un rechazo a enviada no cambia cuándo se envió;
 * - de vuelta en la cola o aprobada: no está enviada, la fecha de envío se borra;
 * - sale de descartada: el motivo y el detalle del descarte ya no corresponden;
 * - aprobada: queda anotado quién aprobó (`opts.approvedBy`; sin origen declarado, nadie);
 * - en la cola, guardada o descartada: ya no está aprobada, se borra quién la había aprobado;
 * - en la cola, aprobada o descartada: si la publicación faltaba, se vuelve a contar de cero. Una que se reabre no
 *   se cierra por una falta de antes;
 * - de enviada a guardada (corrección de un error): conserva la fecha de envío y quién aprobó; si no tenía
 *   fecha se anota ahora, para que la guardada no pueda volver a la cola.
 * Enviada, trabada, entrevista, rechazada y sin respuesta conservan quién aprobó lo que se envió.
 * No valida la transición: eso es `canTransition`.
 */
export function transitionPatch(
    from: { status: string; appliedAt: Date | null },
    to: ApplicationStatusValue,
    opts: { now?: Date; approvedBy?: ApprovalOrigin } = {}
): TransitionPatch {
    const patch: TransitionPatch = { status: to };
    if (to === "APPLIED" && !from.appliedAt && !SENT_STATUSES.includes(from.status)) patch.appliedAt = opts.now ?? new Date();
    if (to === "READY" || to === "APPROVED") patch.appliedAt = null;
    if (from.status === "SKIPPED" && to !== "SKIPPED") {
        patch.skipReason = null;
        patch.skipDetail = null;
    }
    if (to === "READY" || to === "APPROVED" || to === "SKIPPED") patch.linkMissedAt = null;
    if (to === "APPROVED") patch.approvedBy = opts.approvedBy ?? null;
    if (to === "SAVED" && SENT_STATUSES.includes(from.status)) {
        if (!from.appliedAt) patch.appliedAt = opts.now ?? new Date();
        return patch;
    }
    if (to === "READY" || to === "SAVED" || to === "SKIPPED") patch.approvedBy = null;
    return patch;
}
