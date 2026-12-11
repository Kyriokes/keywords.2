import "server-only";

import prisma from "@/lib/prisma";
import { postToMcp } from "@/lib/ia/client";
import { detectKeywords } from "@/lib/keywords/dictionary";
import { withProfileLock } from "@/lib/profileLock";
import { isRateLimitedShared } from "@/lib/rateLimit";
import { hasStorageFor, STORAGE_FULL_MESSAGE, textBytes } from "@/lib/storageQuota";
import { LIMITS, type ActionResult } from "@/lib/validation";
import { detectLanguage, LANGUAGE_NAMES, type LetterLanguage } from "./language";
import { buildCoverLetterPrompt, cleanCoverLetter, findForeignContacts, pickTemplate } from "./prepare";
import { findAiTells } from "./voice";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
// Intentos de carta por perfil y por hora, salgan bien o mal: el tope diario devuelve el lugar cuando
// la IA no responde, este no
const LETTER_ATTEMPTS_PER_HOUR = 30;
// Y por minuto: cada carta son hasta dos pedidos a proveedores que comparten todos los usuarios y que
// limitan los pedidos por minuto; la ráfaga de un perfil no tiene que alcanzar para agotarlos
const LETTER_ATTEMPTS_PER_MINUTE = 6;
// Resultados en los que ningún proveedor llegó a responder: el pedido no ocupa lugar en el tope diario
const NOT_ANSWERED_CODES = ["AI_SERVICE_UNAVAILABLE", "NO_CV"];
// Tope de tecnologías faltantes que se nombran en el pedido: alcanza con las principales
const MAX_MISSING_SKILLS = 10;

interface SkillContext {
    /** Tecnologías que el candidato puede nombrar: las del CV, la carta modelo y el nombre de la empresa. */
    allowed: Set<string>;
    /** Las que pide la oferta y no están en el CV. */
    missing: string[];
}

/** Tecnologías del diccionario en la oferta y en lo que respalda al candidato; null si el diccionario no responde. */
async function skillContext(jobDescription: string, own: string): Promise<SkillContext | null> {
    try {
        const [offer, mine] = await Promise.all([detectKeywords(jobDescription), detectKeywords(own)]);
        const allowed = new Set(mine.map((keyword) => keyword.id));
        const missing = offer.filter((keyword) => !allowed.has(keyword.id)).map((keyword) => keyword.name);
        return { allowed, missing: missing.slice(0, MAX_MISSING_SKILLS) };
    } catch (error) {
        console.error("Cover letter skills not checked:", error);
        return null;
    }
}

/** Con qué se escribe y se revisa la carta de una oferta. */
interface LetterContext {
    /** Idioma de la oferta: el que tiene que tener la carta. */
    language: LetterLanguage;
    cvText: string;
    template: string | null;
    /** Lo que escribió el candidato: su CV y su carta modelo. */
    own: string;
    skills: SkillContext | null;
}

type ReviewedApplication = {
    jobTitle: string;
    company: string | null;
    jobDescription: string;
    cvVariant: { text: string } | null;
};

/** Lee el CV y las cartas modelo del perfil y arma el contexto de la carta; null si no hay CV. */
async function letterContext(profileId: string, application: ReviewedApplication): Promise<LetterContext | null> {
    const [activeCv, templates] = await Promise.all([
        application.cvVariant
            ? null
            : prisma.cV.findFirst({ where: { profileId, isPrimary: true }, select: { text: true } }),
        prisma.coverLetter.findMany({
            where: { profileId, applicationId: null },
            orderBy: { updatedAt: "desc" },
            take: 10,
            select: { text: true },
        }),
    ]);
    const cvText = application.cvVariant?.text ?? activeCv?.text;
    if (!cvText?.trim()) return null;

    const language = detectLanguage(`${application.jobTitle}\n${application.jobDescription}`);
    const template = pickTemplate(templates, language);
    const own = [cvText, template].filter(Boolean).join("\n");
    const skills = await skillContext(application.jobDescription, [own, application.company].filter(Boolean).join("\n"));
    return { language, cvText, template, own, skills };
}

interface LetterReview {
    tells: string[];
    wrongLanguage: boolean;
    unsupported: string[];
    /** Links, mails o teléfonos que no están en el CV ni en la carta modelo. */
    contacts: string[];
}

/** Lo que la carta hace mal según reglas que no dependen del modelo. */
async function reviewLetter(text: string, { language, skills, own }: LetterContext): Promise<LetterReview> {
    let unsupported: string[] = [];
    if (skills) {
        try {
            unsupported = (await detectKeywords(text)).filter((keyword) => !skills.allowed.has(keyword.id)).map((keyword) => keyword.name);
        } catch (error) {
            console.error("Cover letter skills not checked:", error);
        }
    }
    return {
        tells: findAiTells(text),
        wrongLanguage: detectLanguage(text) !== language,
        unsupported,
        contacts: findForeignContacts(text, own),
    };
}

const hasProblems = (review: LetterReview) =>
    review.wrongLanguage || review.unsupported.length > 0 || review.contacts.length > 0 || review.tells.length > 0;

/**
 * Lo que el usuario tiene que mirar antes de que la carta se envíe: no quedó en el idioma de la oferta, afirma
 * experiencia con tecnologías que su CV no respalda o trae links o contactos que no son suyos. Las muletillas no
 * se avisan: afean el texto, pero no le hacen decir a la empresa algo que no es cierto.
 */
function reviewWarnings(review: LetterReview, language: LetterLanguage): string[] {
    const warnings: string[] = [];
    if (review.wrongLanguage) warnings.push(`No quedó en ${LANGUAGE_NAMES[language]}, el idioma de la oferta.`);
    if (review.unsupported.length > 0) {
        warnings.push(`Nombra tecnologías que no están en tu CV: ${review.unsupported.slice(0, MAX_MISSING_SKILLS).join(", ")}.`);
    }
    if (review.contacts.length > 0) {
        warnings.push(`Incluye links o datos de contacto que no están en tu CV ni en tu carta modelo: ${review.contacts.join(", ")}.`);
    }
    return warnings;
}

/** Advertencias de una carta ya escrita (la guardada o la que el usuario editó); sin CV no hay con qué compararla. */
async function letterWarnings(profileId: string, application: ReviewedApplication, text: string): Promise<string[]> {
    const context = await letterContext(profileId, application);
    return context ? reviewWarnings(await reviewLetter(text, context), context.language) : [];
}

/**
 * Si `a` es mejor que `b`: pesa más el idioma, después lo que la carta afirma o agrega sin respaldo (tecnologías
 * inventadas, links y contactos ajenos) y por último las muletillas.
 */
function isBetter(a: LetterReview, b: LetterReview): boolean {
    const rank = (review: LetterReview) => [review.wrongLanguage ? 1 : 0, review.unsupported.length + review.contacts.length, review.tells.length];
    const [x, y] = [rank(a), rank(b)];
    const differs = x.findIndex((value, index) => value !== y[index]);
    return differs >= 0 && x[differs] < y[differs];
}

/** Estados en los que la oferta sigue en la cola: su carta todavía es un borrador. */
const DRAFT_STATUSES = ["READY", "APPROVED", "NEEDS_USER"];

/**
 * La carta se puede reemplazar mientras la oferta esté en la cola y sin enviar. Después es el registro de lo
 * que recibió la empresa: cambiarla dejaría en el historial un texto que nunca se mandó.
 */
const isDraft = (application: { status: string; appliedAt: Date | null }) =>
    DRAFT_STATUSES.includes(application.status) && !application.appliedAt;

const notEditable = {
    ok: false,
    code: "NOT_EDITABLE",
    message: "La carta solo se puede cambiar mientras la oferta está en la cola y sin enviar.",
} as const;
const notFound = { ok: false, code: "NOT_FOUND", message: "La oferta ya no existe." } as const;
const storageFull = { ok: false, code: "STORAGE_FULL", message: STORAGE_FULL_MESSAGE } as const;

/**
 * Bytes que suma al perfil guardar `text` como carta de la oferta: lo que crece respecto de la que ya tenía.
 * Si queda igual o más corta da cero o menos, y hasStorageFor la deja pasar: acortar una carta siempre se puede.
 */
const letterGrowth = (text: string, previous: { text: string } | null | undefined) => textBytes(text) - textBytes(previous?.text);

/**
 * Genera con la IA gratuita el borrador de la carta de una postulación y lo guarda.
 * Sin `overwrite` no toca una carta que ya existe (puede ser la que el usuario editó o la que se envió), tampoco
 * la que aparezca mientras la IA escribe: devuelve esa. Generar o regenerar solo se puede con la oferta en la cola.
 *
 * `warnings` es lo que la revisión encontró en la carta que se devuelve (ver reviewWarnings). La carta se guarda
 * igual, para que el usuario tenga un borrador que corregir, pero quien la pidió sabe que no está lista para enviar.
 */
export async function generateCoverLetterForApplication(
    profileId: string,
    applicationId: string,
    opts: { overwrite?: boolean } = {}
): Promise<ActionResult<{ text: string; warnings: string[] }>> {
    // Un objeto en lugar del id sería un filtro de Prisma: elegiría cualquier oferta del perfil
    if (typeof applicationId !== "string" || !applicationId) {
        return { ok: false, code: "INVALID_INPUT", message: "La oferta no es válida." };
    }
    const application = await prisma.jobApplication.findFirst({
        where: { id: applicationId, profileId },
        select: {
            jobTitle: true,
            company: true,
            jobDescription: true,
            status: true,
            appliedAt: true,
            coverLetter: { select: { text: true } },
            cvVariant: { select: { text: true } },
            profile: { select: { userId: true, user: { select: { name: true } } } },
        },
    });
    if (!application) return notFound;
    if (application.coverLetter && !opts.overwrite) {
        const { text } = application.coverLetter;
        return { ok: true, data: { text, warnings: await letterWarnings(profileId, application, text) } };
    }
    // Antes de los topes y de la IA: una postulación cerrada no gasta un pedido, ni con una carta nueva
    // (quedaría en el historial un texto que nunca se mandó) ni regenerando la que recibió la empresa
    if (!isDraft(application)) return notEditable;
    // Y con la cuenta llena tampoco: la carta se generaría para descartarla al guardar. Se cuenta lo más que
    // puede ocupar una carta (en UTF-8, hasta 3 bytes por carácter) menos la que reemplaza; el chequeo que
    // vale es el del guardado, con el candado
    const maxGrowth = Math.max(1, LIMITS.coverLetter * 3 - textBytes(application.coverLetter?.text));
    if (!(await hasStorageFor(prisma, profileId, maxGrowth))) return storageFull;

    // Acá adentro y no en quien llama: cubre tanto la cola como la tool del agente
    if (await isRateLimitedShared(`cover-letter:${profileId}`, LETTER_ATTEMPTS_PER_HOUR, HOUR_MS)) {
        return { ok: false, code: "RATE_LIMITED", message: "Pediste muchas cartas en poco tiempo. Probá de nuevo en un rato." };
    }
    if (await isRateLimitedShared(`cover-letter-burst:${profileId}`, LETTER_ATTEMPTS_PER_MINUTE, 60_000)) {
        return { ok: false, code: "RATE_LIMITED", message: "Pediste varias cartas seguidas. Esperá un minuto y probá de nuevo." };
    }

    // Cada pedido a la IA se anota antes de hacerlo y después se cuenta: regenerar la misma carta también
    // suma, y dos pedidos simultáneos no pueden pasar los dos con el último lugar libre
    const userId = application.profile.userId;
    const usage = await prisma.usageLog.create({ data: { userId, action: "GENERATE_COVER_LETTER" }, select: { id: true } });
    const releaseUsage = () => prisma.usageLog.delete({ where: { id: usage.id } }).catch((error) => console.error("Cover letter usage not released:", error));
    const recent = await prisma.usageLog.count({
        where: { userId, action: "GENERATE_COVER_LETTER", createdAt: { gte: new Date(Date.now() - DAY_MS) } },
    });
    if (recent > LIMITS.coverLettersPerDay) {
        await releaseUsage();
        return {
            ok: false,
            code: "LIMIT_REACHED",
            message: `Llegaste a ${LIMITS.coverLettersPerDay} cartas generadas en 24 horas. Probá más tarde.`,
        };
    }

    const result = await writeLetter(profileId, applicationId, application, { onlyDraft: !!opts.overwrite });
    // Si la IA respondió y la carta no sirvió (AI_INVALID) el pedido cuenta igual: la oferta la puede
    // armar un tercero para que falle siempre. La cuenta que se llenó mientras la IA escribía no: el chequeo
    // previo ya frena los pedidos de una cuenta llena
    if (!result.ok && (NOT_ANSWERED_CODES.includes(result.code) || result.code === "STORAGE_FULL")) await releaseUsage();
    return result;
}

/**
 * Guarda la carta que el usuario editó en la cola; es la que el agente va a usar al postular. El estado se lee
 * con el candado del perfil, el mismo con el que el agente registra un envío: no se pisa una carta recién enviada.
 * Con ese mismo candado se mira el espacio del perfil: las cartas cuentan para el máximo como el resto de los textos.
 */
export async function saveCoverLetterForApplication(profileId: string, applicationId: unknown, text: unknown): Promise<ActionResult> {
    if (typeof applicationId !== "string" || !applicationId || typeof text !== "string") {
        return { ok: false, code: "INVALID_INPUT", message: "La carta no es válida." };
    }
    const trimmed = text.trim();
    if (!trimmed) return { ok: false, code: "INVALID_INPUT", message: "La carta no puede estar vacía." };
    if (trimmed.length > LIMITS.coverLetter) return { ok: false, code: "INVALID_INPUT", message: "La carta es demasiado larga." };

    return withProfileLock(profileId, async (tx): Promise<ActionResult> => {
        const application = await tx.jobApplication.findFirst({
            where: { id: applicationId, profileId },
            select: { status: true, appliedAt: true, coverLetter: { select: { text: true } } },
        });
        if (!application) return notFound;
        if (!isDraft(application)) return notEditable;
        if (!(await hasStorageFor(tx, profileId, letterGrowth(trimmed, application.coverLetter)))) return storageFull;

        await tx.coverLetter.upsert({
            where: { applicationId },
            create: { profileId, applicationId, text: trimmed },
            update: { text: trimmed },
        });
        return { ok: true, data: undefined };
    });
}

/**
 * Revisa la carta guardada de una postulación con las mismas reglas que la recién generada. Las advertencias no
 * se guardan con la carta: se calculan al leerla, así también valen para la que el usuario editó a mano.
 */
export async function reviewCoverLetterForApplication(profileId: string, applicationId: unknown): Promise<ActionResult<{ warnings: string[] }>> {
    if (typeof applicationId !== "string" || !applicationId) {
        return { ok: false, code: "INVALID_INPUT", message: "La oferta no es válida." };
    }
    const application = await prisma.jobApplication.findFirst({
        where: { id: applicationId, profileId },
        select: {
            jobTitle: true,
            company: true,
            jobDescription: true,
            coverLetter: { select: { text: true } },
            cvVariant: { select: { text: true } },
        },
    });
    if (!application) return notFound;
    if (!application.coverLetter) return { ok: true, data: { warnings: [] } };
    return { ok: true, data: { warnings: await letterWarnings(profileId, application, application.coverLetter.text) } };
}

type LetterApplication = ReviewedApplication & { profile: { user: { name: string | null } } };

/**
 * Arma la carta con la IA, la revisa y la guarda si el perfil tiene espacio, junto con lo que la revisión
 * encontró en la versión que queda. Nunca la guarda si la oferta ya salió de la cola. Sin `onlyDraft` (generar,
 * no regenerar) tampoco reemplaza una carta que apareció mientras la IA escribía: devuelve esa.
 */
async function writeLetter(
    profileId: string,
    applicationId: string,
    application: LetterApplication,
    opts: { onlyDraft: boolean }
): Promise<ActionResult<{ text: string; warnings: string[] }>> {
    const context = await letterContext(profileId, application);
    if (!context) {
        return { ok: false, code: "NO_CV", message: "Cargá tu CV en Mi perfil para generar la carta." };
    }
    const { language, cvText, template, skills } = context;

    const input = {
        jobTitle: application.jobTitle,
        company: application.company,
        jobDescription: application.jobDescription,
        cvText,
        candidateName: application.profile.user.name,
        template,
        language,
        missingSkills: skills?.missing,
    };

    // El pedido nombra la empresa con un marcador para no copiar el dato del portal entre las reglas; si el
    // modelo lo copia tal cual se completa acá, antes de que cleanCoverLetter descarte la carta por tenerlo
    const { company } = application;
    const clean = (raw: string) =>
        cleanCoverLetter(company ? raw.replace(/<nombre de la empresa>/gi, () => company) : raw, LIMITS.coverLetter);

    let text: string | null = null;
    try {
        const { text: raw } = await postToMcp(buildCoverLetterPrompt(input));
        text = clean(raw);
    } catch (error) {
        console.error("Cover letter generation failed:", error);
        return { ok: false, code: "AI_SERVICE_UNAVAILABLE", message: "La IA no respondió. Probá de nuevo en un rato." };
    }
    if (!text) {
        return { ok: false, code: "AI_INVALID", message: "La IA devolvió una carta inutilizable. Probá regenerarla." };
    }

    // Si salió en otro idioma, nombra tecnologías que no están en el CV, trae links o contactos ajenos o suena a
    // IA, se pide una vez más señalando qué corregir; si no mejora o falla, queda la primera: nunca sin carta.
    // Los links y contactos encontrados no se copian al pedido: pudieron salir del texto de la oferta.
    let review = await reviewLetter(text, context);
    if (hasProblems(review)) {
        try {
            const { text: raw } = await postToMcp(
                buildCoverLetterPrompt({
                    ...input,
                    avoid: review.tells,
                    unsupported: review.unsupported,
                    wrongLanguage: review.wrongLanguage,
                    foreignContacts: review.contacts.length > 0,
                })
            );
            const retry = clean(raw);
            const retryReview = retry === null ? null : await reviewLetter(retry, context);
            if (retry !== null && retryReview !== null && isBetter(retryReview, review)) {
                text = retry;
                review = retryReview;
            }
        } catch (error) {
            console.error("Cover letter retry failed:", error);
        }
    }
    // La revisión de la versión que queda, antes de guardarla: es lo que se le avisa a quien pidió la carta
    const warnings = reviewWarnings(review, language);

    // Siempre con el candado del perfil. La IA tarda varios segundos: el estado se vuelve a leer porque mientras
    // tanto el usuario pudo guardar su carta o el agente registrar el envío, y esa carta es la que tiene que
    // quedar. Y el espacio del perfil se mira en la misma transacción que guarda, así dos cartas simultáneas no
    // pasan las dos con el último lugar.
    const letter = text;
    const saved = await withProfileLock(
        profileId,
        async (tx): Promise<ActionResult<{ text: string; warnings: string[] }> | { existing: string }> => {
            const current = await tx.jobApplication.findFirst({
                where: { id: applicationId, profileId },
                select: { status: true, appliedAt: true, coverLetter: { select: { text: true } } },
            });
            if (!current) return notFound;
            // Sin regenerar no se toca una carta que apareció mientras tanto: se devuelve esa
            if (!opts.onlyDraft && current.coverLetter) return { existing: current.coverLetter.text };
            if (!isDraft(current)) return notEditable;
            if (!(await hasStorageFor(tx, profileId, letterGrowth(letter, current.coverLetter)))) return storageFull;

            await tx.coverLetter.upsert({
                where: { applicationId },
                create: { profileId, applicationId, text: letter },
                update: { text: letter },
            });
            return { ok: true, data: { text: letter, warnings } };
        }
    );
    if (!("existing" in saved)) return saved;
    // Las advertencias de la carta que quedó se calculan fuera del candado: hacen consultas que no tienen por
    // qué frenar las otras escrituras del perfil
    return { ok: true, data: { text: saved.existing, warnings: await letterWarnings(profileId, application, saved.existing) } };
}
