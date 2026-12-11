import "server-only";

import prisma from "@/lib/prisma";
import { companyKey } from "./company";

/**
 * Tope de postulaciones a una misma empresa en 30 días. La búsqueda lo aplica al traer ofertas; cuando una oferta
 * se carga o se aprueba por otro camino, las mismas cuentas sirven para avisar.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Ventana del tope de ofertas por empresa. */
const COMPANY_WINDOW_DAYS = 30;
export const DEFAULT_MAX_PER_COMPANY = 2;
/** Estados que cuentan para el tope por empresa: lo que ya está en la cola o se envió. */
const COUNTED_STATUSES = new Set(["READY", "APPROVED", "NEEDS_USER", "APPLIED", "INTERVIEW"]);
/** Los que ya se enviaron. */
const SENT_STATUSES = new Set(["APPLIED", "INTERVIEW"]);

export interface CompanyCapApplication {
    status: string;
    /** Cuándo se cargó. */
    date: Date | null;
    /** Cuándo se envió de verdad, si se sabe. */
    appliedAt?: Date | null;
}

/** Desde cuándo cuentan las postulaciones para el tope. */
export const companyWindowStart = (now: Date) => new Date(now.getTime() - COMPANY_WINDOW_DAYS * DAY_MS);

/**
 * Si una postulación cuenta para el tope. Las enviadas cuentan desde que se enviaron: una oferta puede esperar
 * semanas en la cola, y contarla por la fecha de carga dejaba el contador en cero justo cuando se postulaba.
 * Las que siguen en la cola cuentan por la fecha en que se cargaron.
 */
export function countsForCompanyCap(app: CompanyCapApplication, since: Date): boolean {
    if (!COUNTED_STATUSES.has(app.status)) return false;
    const when = (SENT_STATUSES.has(app.status) ? app.appliedAt : null) ?? app.date;
    return !!when && when.getTime() >= since.getTime();
}

/**
 * Avisos para ofertas que se cargan o se aprueban fuera de la búsqueda: uno por cada empresa de esas ofertas que,
 * contándolas, ya pasa el tope del perfil. No bloquea nada: el pedido lo hizo el usuario, pero tiene que saberlo.
 */
export async function companyCapWarnings(profileId: string, applicationIds: string[], now: Date = new Date()): Promise<string[]> {
    if (applicationIds.length === 0) return [];
    const since = companyWindowStart(now);
    const [settings, applications] = await Promise.all([
        prisma.jobSearchSettings.findUnique({ where: { profileId }, select: { maxPerCompanyPerMonth: true } }),
        prisma.jobApplication.findMany({
            where: {
                profileId,
                company: { not: null },
                OR: [{ id: { in: applicationIds } }, { date: { gte: since } }, { appliedAt: { gte: since } }],
            },
            select: { id: true, company: true, status: true, date: true, appliedAt: true },
        }),
    ]);
    const max = settings?.maxPerCompanyPerMonth ?? DEFAULT_MAX_PER_COMPANY;

    const asked = new Set(applicationIds);
    const names = new Map<string, string>();
    const counts = new Map<string, number>();
    for (const application of applications) {
        const key = companyKey(application.company);
        if (!key || !application.company) continue;
        const isAsked = asked.has(application.id);
        if (isAsked && !names.has(key)) names.set(key, application.company.trim());
        // Las ofertas por las que se pregunta cuentan siempre: están por postularse, se hayan cargado cuando sea
        if (isAsked || countsForCompanyCap(application, since)) counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return Array.from(names).flatMap(([key, company]) => {
        const count = counts.get(key) ?? 0;
        return count > max
            ? [`Ya son ${count} postulaciones a ${company} entre la cola y lo enviado en ${COMPANY_WINDOW_DAYS} días; tu tope es ${max} por empresa.`]
            : [];
    });
}
