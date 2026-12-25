// Nombres y colores de los estados de una postulación. Sin Prisma: lo importan los componentes.
import type { ApplicationStatusValue } from "@/lib/validation";

export const STATUS_LABELS: Record<ApplicationStatusValue, string> = {
    APPLIED: "Enviada",
    INTERVIEW: "Entrevista",
    SAVED: "Guardada",
    REJECTED: "Rechazada",
    NO_RESPONSE: "Sin respuesta",
    READY: "En cola",
    APPROVED: "Aprobada",
    NEEDS_USER: "Requiere acción",
    SKIPPED: "Descartada",
};

export const STATUS_OPTIONS = (Object.keys(STATUS_LABELS) as ApplicationStatusValue[]).map((value) => ({
    value,
    label: STATUS_LABELS[value],
}));

export const STATUS_COLOR_CLASS: Record<ApplicationStatusValue, string> = {
    APPLIED: "text-primary",
    INTERVIEW: "text-amber-600",
    SAVED: "text-muted-foreground",
    REJECTED: "text-red-600",
    NO_RESPONSE: "text-muted-foreground",
    READY: "text-muted-foreground",
    APPROVED: "text-primary",
    NEEDS_USER: "text-amber-600",
    SKIPPED: "text-muted-foreground",
};

/**
 * Quién aprobó una postulación (columna `approvedBy`): el usuario en la web, el agente por MCP o la
 * aprobación automática de la búsqueda. Lo que aprueba el agente es un consentimiento que solo él declara.
 */
export const APPROVAL_ORIGINS = ["USER", "AGENT", "AUTO"] as const;

export type ApprovalOrigin = (typeof APPROVAL_ORIGINS)[number];

/** Lo que la cola muestra en una oferta aprobada que no aprobó el usuario; lo demás no lleva aviso. */
const APPROVAL_NOTES: Partial<Record<ApprovalOrigin, string>> = {
    AGENT: "Aprobada por el agente",
    AUTO: "Aprobada automáticamente",
};

/** Aviso de quién aprobó una oferta, o null si no está aprobada, la aprobó el usuario o no quedó anotado. */
export function approvalNote(status: string, approvedBy: string | null): string | null {
    if (status !== "APPROVED" || !approvedBy || !Object.hasOwn(APPROVAL_NOTES, approvedBy)) return null;
    return APPROVAL_NOTES[approvedBy as ApprovalOrigin] ?? null;
}

export function isApplicationStatus(value: unknown): value is ApplicationStatusValue {
    return typeof value === "string" && Object.hasOwn(STATUS_LABELS, value);
}

/** Lo que elige el filtro del historial: un estado o todos. */
export type StatusFilter = ApplicationStatusValue | "all";

export const isStatusFilter = (value: unknown): value is StatusFilter => value === "all" || isApplicationStatus(value);
