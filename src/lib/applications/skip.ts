import "server-only";

import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { isTechnologyCategory } from "@/lib/keywords/categories";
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

/**
 * Cómo queda lo que enseña un descarte: activo (LEARNED) si lo hizo el usuario en la app, o como sugerencia
 * (SUGGESTED) si lo informó el agente, porque ese pedido del usuario solo lo declara el agente.
 */
export type LearnOrigin = "LEARNED" | "SUGGESTED";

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
 * Aprende de un descarte que ya quedó escrito: por tecnología o por empresa crea las preferencias para que la
 * búsqueda no traiga más esas ofertas ("Java o Kotlin" enseña las dos). Con `origin` SUGGESTED (descartes del
 * agente) quedan como sugerencias: la búsqueda no las aplica hasta que el usuario las confirma en la app.
 * Devuelve las que son nuevas; ninguna si el motivo no enseña nada o ya existían. Toma el candado del perfil:
 * no se llama dentro de otra transacción con ese candado.
 */
export async function learnFromSkip(
    profileId: string,
    input: Pick<SkipInput, "reason" | "detail">,
    application: { company: string | null; jobTitle: string },
    origin: LearnOrigin = "LEARNED"
): Promise<Learned[]> {
    const kind = input.reason ? LEARNED_FROM[input.reason] : undefined;
    if (!kind) return [];
    const offer = `${application.company ?? "una oferta"} (${application.jobTitle}) el ${dateLabel(new Date())}`;
    const learned: Learned[] = [];
    for (const value of await learnedValues(kind, input.detail?.trim() || undefined, application.company)) {
        const saved = await savePreference(profileId, {
            kind,
            value,
            origin,
            note: origin === "SUGGESTED" ? `Descartada desde el chat: ${offer}` : `Descartaste ${offer}`,
        });
        if (saved.ok && saved.data.created) learned.push({ kind, value: saved.data.value });
    }
    return learned;
}

/**
 * Descarta ofertas guardando el motivo y aprende de él: un descarte por tecnología o por empresa
 * crea la preferencia para que la búsqueda no las traiga más (o la sugerencia, con `origin` SUGGESTED;
 * ahí `learned` trae lo sugerido). Solo toca ofertas del perfil que estén en uno de los estados permitidos.
 * `unchanged` es lo que además tiene que seguir igual al escribir, si el descarte se decidió con datos leídos antes.
 */
export async function skipApplications(
    profileId: string,
    items: SkipInput[],
    allowedStatuses: readonly string[],
    origin: LearnOrigin = "LEARNED",
    unchanged: Prisma.JobApplicationWhereInput = {}
): Promise<SkipResult> {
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
            where: { ...unchanged, id: application.id, profileId, status: { in: [...allowedStatuses] } },
            data: skipData(application.notes, input),
        });
        if (count !== 1) continue;
        skipped.push(application.id);

        learned.push(...(await learnFromSkip(profileId, input, application, origin)));
    }

    return { skipped, learned };
}

/**
 * Qué se guarda: la empresa de la oferta, o cada tecnología del detalle con el nombre del diccionario ("Java o
 * Kotlin" enseña las dos). Un detalle que el diccionario no conoce se guarda como está escrito y la búsqueda lo
 * compara como palabras enteras; uno que solo nombra metodologías o habilidades no enseña nada, porque la búsqueda
 * no descarta por ellas y avisar que se aprendió sería mentira.
 */
async function learnedValues(kind: PreferenceKind, detail: string | undefined, company: string | null): Promise<string[]> {
    if (kind === "AVOID_COMPANY") return [detail ?? company].filter((value): value is string => !!value);
    if (!detail) return [];
    const known = await detectKeywords(detail);
    if (known.length === 0) return [detail];
    return known.filter((keyword) => isTechnologyCategory(keyword.category)).map((keyword) => keyword.name);
}
