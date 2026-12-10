import "server-only";

import prisma from "@/lib/prisma";
import { detectKeywords } from "@/lib/keywords/dictionary";
import { LEARNED_FROM, type PreferenceKind } from "@/lib/preferences/kinds";
import { savePreference } from "@/lib/preferences/preferences";
import { appendNote } from "./notes";
import { skipNote, type SkipReason } from "./skipReasons";
import { transitionPatch } from "./transitions";

export interface SkipInput {
    id: string;
    reason?: SkipReason;
    detail?: string;
}

/** Una preferencia nueva que salió de un descarte. */
export interface Learned {
    kind: PreferenceKind;
    value: string;
}

export interface SkipResult {
    skipped: string[];
    learned: Learned[];
}

const dateLabel = (date: Date) => date.toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" });

/**
 * Lo que se escribe al descartar una oferta: el estado con sus efectos (ya no está aprobada), el motivo,
 * el detalle y la línea que queda en las notas. Lo comparte quien escribe el descarte en su propia transacción.
 */
export function skipData(notes: string | null, input: Pick<SkipInput, "reason" | "detail">) {
    const detail = input.detail?.trim() || undefined;
    return {
        // Los efectos de entrar a descartada no dependen del estado anterior, que acá puede ser cualquiera de los permitidos
        ...transitionPatch({ status: "READY", appliedAt: null }, "SKIPPED"),
        skipReason: input.reason ?? null,
        skipDetail: detail ?? null,
        notes: appendNote(notes, skipNote(input.reason, detail)),
    };
}

/**
 * Aprende de un descarte que ya quedó escrito: por tecnología o por empresa crea la preferencia para que la
 * búsqueda no traiga más esas ofertas. Devuelve la preferencia si es nueva; null si el motivo no enseña nada
 * o ya existía. Toma el candado del perfil: no se llama dentro de otra transacción con ese candado.
 */
export async function learnFromSkip(
    profileId: string,
    input: Pick<SkipInput, "reason" | "detail">,
    application: { company: string | null; jobTitle: string }
): Promise<Learned | null> {
    const kind = input.reason ? LEARNED_FROM[input.reason] : undefined;
    if (!kind) return null;
    const value = await learnedValue(kind, input.detail?.trim() || undefined, application.company);
    if (!value) return null;
    const saved = await savePreference(profileId, {
        kind,
        value,
        origin: "LEARNED",
        note: `Descartaste ${application.company ?? "una oferta"} (${application.jobTitle}) el ${dateLabel(new Date())}`,
    });
    return saved.ok && saved.data.created ? { kind, value: saved.data.value } : null;
}

/**
 * Descarta ofertas guardando el motivo y aprende de él: un descarte por tecnología o por empresa
 * crea la preferencia para que la búsqueda no las traiga más. Solo toca ofertas del perfil que estén
 * en uno de los estados permitidos.
 */
export async function skipApplications(profileId: string, items: SkipInput[], allowedStatuses: readonly string[]): Promise<SkipResult> {
    const byId = new Map(items.map((item) => [item.id, item]));
    if (byId.size === 0) return { skipped: [], learned: [] };

    const found = await prisma.jobApplication.findMany({
        where: { id: { in: Array.from(byId.keys()) }, profileId, status: { in: [...allowedStatuses] } },
        select: { id: true, company: true, jobTitle: true, notes: true },
    });

    const skipped: string[] = [];
    const learned: Learned[] = [];
    for (const application of found) {
        const input = byId.get(application.id)!;
        // La escritura repite el filtro: entre la lectura y este punto el agente pudo registrarla como enviada,
        // y descartarla ahí pisaba una postulación hecha (y aprendía a evitar esa empresa)
        const { count } = await prisma.jobApplication.updateMany({
            where: { id: application.id, profileId, status: { in: [...allowedStatuses] } },
            data: skipData(application.notes, input),
        });
        if (count !== 1) continue;
        skipped.push(application.id);

        const lesson = await learnFromSkip(profileId, input, application);
        if (lesson) learned.push(lesson);
    }

    return { skipped, learned };
}

/** Qué se guarda: la tecnología con el nombre del diccionario si la conoce, o la empresa de la oferta. */
async function learnedValue(kind: PreferenceKind, detail: string | undefined, company: string | null): Promise<string | null> {
    if (kind === "AVOID_COMPANY") return detail ?? company;
    if (!detail) return null;
    const [known] = await detectKeywords(detail);
    return known?.name ?? detail;
}
