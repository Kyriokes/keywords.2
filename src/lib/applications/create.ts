import "server-only";

import prisma from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { isProviderId, type ProviderId } from "@/lib/ia/providers/ids";
import { detectKeywords, resolveTerms } from "@/lib/keywords/dictionary";
import { guardField, guardPosting, guardWarnings, visibleText } from "@/lib/ingest/postingGuard";
import { withProfileLock } from "@/lib/profileLock";
import { classifyJobTitle } from "@/lib/positions/dictionary";
import { isManualOffer } from "./applyMode";
import { linkKey } from "./linkKey";
import { appendNote } from "./notes";
import { recordStatusEvent } from "./events";
import { matchByRequirements, offerSections, scoreOffer } from "./match";
import { isSentStatus } from "./transitions";
import type { ApprovalOrigin } from "./status";
import { LIMITS, createApplicationSchema, firstIssueMessage, parseApplicationStatus, type ActionResult } from "@/lib/validation";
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
 * true si el perfil ya tiene esta oferta: otra con el mismo id en la fuente, o cuya publicación o cuyo formulario
 * es este mismo link.
 *
 * Los links se comparan acá, por su clave (linkKey), y no con un filtro de la base. Así la misma oferta con otra
 * escritura (barra final, parámetros de seguimiento, http, www, mayúsculas del dominio) no entra dos veces, y los caracteres
 * %, _ y \ de un link son texto: un filtro sin distinguir mayúsculas los tomaba como comodines, rechazaba
 * ofertas que no estaban y fallaba con un link terminado en barra invertida.
 * El formulario de la oferta nueva no se compara: dos ofertas distintas pueden compartir la página general de
 * empleos de la empresa.
 * Lee tres columnas cortas de las ofertas del perfil (como mucho LIMITS.applicationsPerProfile filas).
 */
async function alreadyInProfile(
    client: Pick<Prisma.TransactionClient, "jobApplication">,
    profileId: string,
    offer: { link?: string; externalId?: string }
): Promise<boolean> {
    if (!offer.link && !offer.externalId) return false;
    const key = offer.link ? linkKey(offer.link) : null;
    const existing = await client.jobApplication.findMany({
        where: { profileId },
        select: { link: true, applyUrl: true, externalId: true },
    });
    return existing.some(
        (other) =>
            (!!offer.externalId && other.externalId === offer.externalId) ||
            (key !== null && [other.link, other.applyUrl].some((url) => !!url && linkKey(url) === key))
    );
}

/**
 * Crea una postulación en el perfil indicado. La comparten la carga desde la app y el agente:
 * valida, respeta el máximo por perfil, evita ofertas repetidas y clasifica título y keywords.
 * Si entra aprobada, `opts.approvedBy` deja anotado quién la aprobó.
 *
 * `data.applyMode` es lo que pide quien llama desde el servidor (la búsqueda lo calcula; la app y el agente
 * mandan uno fijo): nunca se copia de lo que escribió el navegador o el agente. Sobre ese pedido manda el dominio.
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
    // Lo pegado y lo que carga el agente llegan sin pasar por la búsqueda: acá se les saca lo que no se ve, antes de
    // comparar y clasificar. Lo que se ve queda igual; si le habla a una IA se avisa al leer la oferta (postingWarnings)
    const { jobTitle: rawTitle, company: rawCompany, jobDescription: rawDescription, notes } = parsed.data;
    const posting = guardPosting(rawDescription, "text");
    // De una orden escrita con caracteres invisibles no queda rastro en el texto: se anota, como hace la búsqueda
    const hidden = [...posting.findings, ...guardField(rawTitle), ...guardField(rawCompany ?? null)].filter(({ kind }) => kind === "HIDDEN_HTML");
    const input = {
        ...parsed.data,
        jobTitle: visibleText(rawTitle).trim(),
        company: (rawCompany && visibleText(rawCompany).trim()) || undefined,
        jobDescription: posting.text,
        notes: guardWarnings(hidden).reduce(appendNote, notes ?? "") || undefined,
    };
    if (!input.jobTitle) return { ok: false, code: "INVALID_INPUT", message: "El título de la oferta no tiene letras que se vean." };
    const provider = isProviderId(input.provider) ? input.provider : undefined;
    // El dominio manda en todos los ingresos (la app, el agente, la búsqueda): una oferta cuya publicación o
    // cuyo formulario está en un portal manual nunca queda como formulario que completa el agente, diga lo que
    // diga el pedido. Se mira acá, con los links que el schema ya normalizó ("www.linkedin.com/..." ya trae https).
    const applyMode = input.applyMode && isManualOffer(input.link, input.applyUrl) ? "UNSUPPORTED" : input.applyMode;

    // Los controles y lo que hace falta para crearla no dependen entre sí: van en paralelo.
    // La búsqueda automática crea decenas por corrida y cada viaje a la base suma.
    // Este control es el descarte rápido (no gasta diccionario ni clasificación en un pedido que no entra);
    // el que vale es el que se repite más abajo, dentro del candado del perfil.
    const [total, duplicate, position, activeCv] = await Promise.all([
        prisma.jobApplication.count({ where: { profileId } }),
        alreadyInProfile(prisma, profileId, input),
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
    // La categoría y si está verificada se leen de la base: los términos recibidos pueden ser keywords nuevas,
    // sin verificar, que quedan guardadas en la oferta pero no cuentan para el match (scoreOffer).
    let score = input.score;
    if (score === undefined) {
        const [cvKeywords, offerKeywords] = await Promise.all([
            activeCv ? prisma.cVKeyword.findMany({ where: { cvId: activeCv.id }, select: { keywordId: true } }) : [],
            prisma.keyword.findMany({
                where: { id: { in: keywordIds } },
                select: { id: true, canonicalText: true, category: true, isApproved: true },
            }),
        ]);
        const all = offerKeywords.map(({ canonicalText, ...keyword }) => ({ ...keyword, name: canonicalText }));
        const byRequirements = matchByRequirements();
        const sections = byRequirements
            ? await offerSections(input.jobDescription, all, detectKeywords)
            : { required: [], preferred: [] };
        score = scoreOffer({ all, ...sections, cvKeywordIds: cvKeywords.map((k) => k.keywordId) }, byRequirements).score ?? undefined;
    }

    // Contar, revisar si ya está y crear van juntos bajo el candado del perfil: sin él, dos pedidos
    // simultáneos leían el mismo conteo y pasaban los dos el tope o guardaban la misma oferta dos veces.
    const application = await withProfileLock(profileId, async (tx) => {
        if ((await tx.jobApplication.count({ where: { profileId } })) >= LIMITS.applicationsPerProfile) return limitReached;
        if (await alreadyInProfile(tx, profileId, input)) return duplicateLink;
        if (!(await hasStorageFor(tx, profileId, textBytes(input.jobDescription, input.notes)))) return storageFull;

        // Sin estado, la base la deja enviada
        const status = input.status ?? "APPLIED";
        // Una que entra enviada se envió en su fecha o ahora
        const now = new Date();
        const appliedAt = isSentStatus(status) ? (input.date ?? now) : undefined;
        const created = await tx.jobApplication.create({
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
                // Con fecha de envío figura entre las enviadas igual que las que se marcan después
                ...(appliedAt ? { appliedAt } : {}),

                company: input.company,
                source: input.source,
                applyUrl: input.applyUrl,
                applyMode,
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

        // El historial de una que entra ya enviada. Solo la app las carga así (a mano o desde un respaldo). Si ya
        // tiene respuesta de la empresa, no se sabe cuándo se envió ni cuándo respondió: las dos fechas son aproximadas
        if (appliedAt) {
            const answered = status !== "APPLIED";
            // La fecha de envío puede estar adelantada (la de hoy se guarda a las 12:00 UTC). En el historial no:
            // quedaría después de lo que se anote desde ahora, y un APPLIED al final borra la entrevista
            const sentAt = new Date(Math.min(appliedAt.getTime(), now.getTime()));
            await recordStatusEvent(tx, created.id, "APPLIED", "USER", sentAt, { approximate: answered });
            if (answered) {
                // Siempre después del envío, aunque sea por un milisegundo: el orden no depende de desempates
                const answeredAt = new Date(Math.max(now.getTime(), sentAt.getTime() + 1));
                await recordStatusEvent(tx, created.id, status, "USER", answeredAt, { approximate: true });
            }
        }
        return created;
    });
    if ("ok" in application) return application;

    return { ok: true, data: { application, provider } };
}

/** Lo único que se toma de un pedido de la app web: lo que el usuario escribe o elige. */
const WEB_FIELDS = [
    "jobTitle",
    "jobDescription",
    "link",
    "detectedWords",
    "positionTitle",
    "provider",
    "reviewed",
    // Fecha y estado originales: los manda la restauración de un respaldo, para no perder el historial
    "date",
    "status",
    "company",
    "applyUrl",
] as const;

/** Estados de la cola de postulación asistida: ahí hace falta saber quién envía el formulario. */
const QUEUE_STATUSES: readonly string[] = ["READY", "APPROVED", "NEEDS_USER"];

/**
 * Crea una postulación con lo que manda la app web (cargar una oferta o restaurar un respaldo). El pedido lo
 * arma el navegador del usuario, así que solo se toman los campos que son suyos. Lo que maneja el sistema no
 * sale del pedido: el match se calcula con el CV, quién envía el formulario lo decide su dominio, la aprobación
 * queda a nombre del usuario, y la fuente, el id externo, el nivel, las notas y la fecha de envío no se aceptan.
 */
export async function createApplicationFromWeb(
    profileId: string,
    data: unknown
): Promise<ActionResult<{ application: ApplicationWithRelations; provider?: ProviderId }>> {
    if (typeof data !== "object" || data === null) {
        return { ok: false, code: "INVALID_INPUT", message: "Los datos de la postulación no son válidos." };
    }
    const sent = data as Record<string, unknown>;
    const picked = Object.fromEntries(WEB_FIELDS.filter((field) => Object.hasOwn(sent, field)).map((field) => [field, sent[field]]));

    // En la cola entra como formulario del agente salvo que el dominio diga otra cosa (createApplicationForProfile);
    // en el historial no lleva modo, como hasta ahora
    const status = parseApplicationStatus(picked.status);
    const applyMode = status && QUEUE_STATUSES.includes(status) ? "EXTERNAL_FORM" : undefined;

    return createApplicationForProfile(profileId, { ...picked, applyMode }, { approvedBy: "USER" });
}
