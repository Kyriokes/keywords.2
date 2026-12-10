import "server-only";

import prisma from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { isProviderId, type ProviderId } from "@/lib/ia/providers/ids";
import { detectKeywords, resolveTerms } from "@/lib/keywords/dictionary";
import { withProfileLock } from "@/lib/profileLock";
import { classifyJobTitle } from "@/lib/positions/dictionary";
import { computeMatchScore } from "./prepare";
import type { ApprovalOrigin } from "./status";
import { LIMITS, createApplicationSchema, firstIssueMessage, type ActionResult } from "@/lib/validation";
import { hasStorageFor, STORAGE_FULL_MESSAGE, textBytes } from "@/lib/storageQuota";

export const applicationInclude = {
    keywords: {
        include: { keyword: true },
    },
    position: true,
    canonicalPosition: true,
} satisfies Prisma.JobApplicationInclude;

export type ApplicationWithRelations = Prisma.JobApplicationGetPayload<{ include: typeof applicationInclude }>;

type Rejection = { ok: false; code: string; message: string };

const limitReached: Rejection = {
    ok: false,
    code: "LIMIT_REACHED",
    message: `Alcanzaste el máximo de ${LIMITS.applicationsPerProfile} postulaciones.`,
};
const duplicateLink: Rejection = { ok: false, code: "DUPLICATE_LINK", message: "Esta oferta ya existe (link duplicado)." };
const storageFull: Rejection = { ok: false, code: "STORAGE_FULL", message: STORAGE_FULL_MESSAGE };

/**
 * Crea una postulación en el perfil indicado. La comparten la carga desde la app y el agente:
 * valida, respeta el máximo por perfil, evita links repetidos y clasifica título y keywords.
 * Si entra aprobada, `opts.approvedBy` deja anotado quién la aprobó.
 */
export async function createApplicationForProfile(
    profileId: string,
    data: unknown,
    // Lo fija quien llama desde el servidor (la búsqueda, el agente, la app); nunca sale de `data`
    opts: { approvedBy?: ApprovalOrigin } = {}
): Promise<ActionResult<{ application: ApplicationWithRelations; provider?: ProviderId }>> {
    const parsed = createApplicationSchema.safeParse(data);
    if (!parsed.success) {
        return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) };
    }
    const input = parsed.data;
    const provider = isProviderId(input.provider) ? input.provider : undefined;

    // Los controles y lo que hace falta para crearla no dependen entre sí: van en paralelo.
    // La búsqueda automática crea decenas por corrida y cada viaje a la base suma.
    // Este control es el descarte rápido (no gasta diccionario ni clasificación en un pedido que no entra);
    // el que vale es el que se repite más abajo, dentro del candado del perfil.
    const [total, duplicate, position, activeCv] = await Promise.all([
        prisma.jobApplication.count({ where: { profileId } }),
        input.link
            ? prisma.jobApplication.findFirst({
                  where: { profileId, link: { equals: input.link, mode: "insensitive" } },
                  select: { id: true },
              })
            : null,
        input.positionTitle
            ? prisma.position.findFirst({ where: { profileId, title: input.positionTitle }, select: { id: true } })
            : null,
        prisma.cV.findFirst({ where: { profileId, isPrimary: true }, select: { id: true } }),
    ]);
    if (total >= LIMITS.applicationsPerProfile) return limitReached;
    if (duplicate) return duplicateLink;
    const positionId = position?.id;

    // Keywords: los términos recibidos pasan por el diccionario. Si la lista no fue revisada
    // (postulaciones importadas) se suman los que el diccionario detecta en la descripción;
    // si fue revisada no, porque volvería a agregar lo que el usuario quitó.
    // Los términos nuevos se crean a nombre del perfil: así vale su tope diario de keywords nuevas.
    const detected = input.reviewed ? [] : await detectKeywords(input.jobDescription);
    const keywordIds = Array.from(
        new Set([...(await resolveTerms(input.detectedWords, { createdByProfileId: profileId })), ...detected.map((k) => k.id)])
    ).slice(0, LIMITS.applicationKeywords);

    const classified = await classifyJobTitle(input.jobTitle);

    // Si no viene un score de afuera, se calcula: tecnologías de la oferta que ya están en el CV activo.
    // La categoría se lee de la base porque los términos recibidos pueden ser keywords nuevas, sin verificar.
    let score = input.score;
    if (score === undefined) {
        const [cvKeywords, offerKeywords] = await Promise.all([
            activeCv ? prisma.cVKeyword.findMany({ where: { cvId: activeCv.id }, select: { keywordId: true } }) : [],
            prisma.keyword.findMany({ where: { id: { in: keywordIds } }, select: { id: true, category: true } }),
        ]);
        score = computeMatchScore(offerKeywords, cvKeywords.map((k) => k.keywordId)) ?? undefined;
    }

    // Contar, revisar el link y crear van juntos bajo el candado del perfil: sin él, dos pedidos
    // simultáneos leían el mismo conteo y pasaban los dos el tope o guardaban el mismo link dos veces.
    const application = await withProfileLock(profileId, async (tx) => {
        if ((await tx.jobApplication.count({ where: { profileId } })) >= LIMITS.applicationsPerProfile) return limitReached;
        if (
            input.link &&
            (await tx.jobApplication.findFirst({
                where: { profileId, link: { equals: input.link, mode: "insensitive" } },
                select: { id: true },
            }))
        ) {
            return duplicateLink;
        }
        if (!(await hasStorageFor(tx, profileId, textBytes(input.jobDescription, input.notes)))) return storageFull;

        return tx.jobApplication.create({
            data: {
                profileId,
                jobTitle: input.jobTitle,
                jobDescription: input.jobDescription,
                link: input.link,
                provider,
                // Sin valor, la base pone la fecha de hoy y el estado inicial
                date: input.date,
                status: input.status,
                approvedBy: input.status === "APPROVED" ? (opts.approvedBy ?? null) : null,

                company: input.company,
                source: input.source,
                applyUrl: input.applyUrl,
                applyMode: input.applyMode,
                externalId: input.externalId,
                score,
                notes: input.notes,

                // Relations
                positionId,
                originalPositionTitle: input.positionTitle, // Snapshot History
                canonicalPositionId: classified.roleId,
                // El título manda; si no dice el nivel, vale el que dedujo la búsqueda
                seniority: classified.seniority ?? input.seniority,
                cvId: activeCv?.id,

                // Keywords Relation
                keywords: {
                    create: keywordIds.map((keywordId) => ({ keywordId })),
                },
            },
            include: applicationInclude,
        });
    });
    if ("ok" in application) return application;

    return { ok: true, data: { application, provider } };
}
