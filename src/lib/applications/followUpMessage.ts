import "server-only";

import prisma from "@/lib/prisma";
import { postToMcp } from "@/lib/ia/client";
import { ProviderTruncatedError } from "@/lib/ia/helpers/classifyProviderError";
import { detectKeywords } from "@/lib/keywords/dictionary";
import { LIMITS, type ActionResult } from "@/lib/validation";
import { skillContext } from "./coverLetter";
import { followUpState } from "./followUp";
import {
    buildFollowUpPrompt,
    followUpPlan,
    generatedWarnings,
    hasProblems,
    inspectFollowUp,
    isBetterDraft,
    parseFollowUp,
    withoutJobTitle,
    type FollowUpDraft,
    type FollowUpInput,
    type FollowUpKind,
    type FollowUpReview,
    type ReviewInput,
} from "./followUpDraft";
import { detectLanguage } from "./language";
import { withWritingQuota } from "./writingQuota";

// Si el navegador no manda una zona horaria válida: la que usa el resto de la app
const DEFAULT_TIME_ZONE = "America/Argentina/Buenos_Aires";
const MAX_TIME_ZONE_CHARS = 64;

/** Las cartas y los mensajes gastan los mismos lugares: el texto lo dice para que se entienda el número. */
const QUOTA_MESSAGES = {
    perHour: "Le pediste muchos textos a la IA en poco tiempo. Probá de nuevo en un rato.",
    perMinute: "Le pediste varios textos seguidos a la IA. Esperá un minuto y probá de nuevo.",
    perDay: `Llegaste a ${LIMITS.coverLettersPerDay} textos generados con la IA en 24 horas, entre cartas y mensajes. Probá más tarde.`,
};

export interface WrittenFollowUp extends FollowUpDraft {
    kind: FollowUpKind;
    /** Lo que la revisión encontró en este texto y la pantalla no puede recalcular (generatedWarnings). */
    warnings: string[];
}

function validTimeZone(value: unknown): string {
    if (typeof value !== "string" || !value || value.length > MAX_TIME_ZONE_CHARS) return DEFAULT_TIME_ZONE;
    try {
        new Intl.DateTimeFormat("es", { timeZone: value });
        return value;
    } catch {
        return DEFAULT_TIME_ZONE;
    }
}

/**
 * Escribe con la IA el borrador del mensaje que toca mandar ahora. Cuál es se calcula acá con el historial: no se le
 * cree al navegador. No guarda nada ni anota el seguimiento; el texto queda en la pantalla y lo manda el usuario.
 */
export async function writeFollowUpDraft(profileId: string, id: string, timeZone: unknown): Promise<ActionResult<WrittenFollowUp>> {
    const application = await prisma.jobApplication.findFirst({
        where: { id, profileId },
        select: {
            jobTitle: true,
            company: true,
            jobDescription: true,
            status: true,
            appliedAt: true,
            events: { select: { type: true, status: true, occurredAt: true, approximate: true, note: true } },
            interviews: { select: { startsAt: true, createdAt: true } },
            cvVariant: { select: { text: true } },
            profile: { select: { userId: true, user: { select: { name: true } } } },
        },
    });
    if (!application) return { ok: false, code: "NOT_FOUND", message: "La postulación ya no existe." };

    const { jobTitle, company, jobDescription, appliedAt, events } = application;
    const state = followUpState(application, new Date());
    const plan = state && followUpPlan(state);
    if (!plan || !appliedAt) {
        return { ok: false, code: "NOT_DUE", message: "Esta postulación cambió: ahora no hay un mensaje para preparar." };
    }

    // Antes de los topes: sin CV no hay con qué escribir, y el intento no tiene que gastarse
    const cv = application.cvVariant ?? (await prisma.cV.findFirst({ where: { profileId, isPrimary: true }, select: { text: true } }));
    if (!cv?.text.trim()) return { ok: false, code: "NO_CV", message: "Para preparar el mensaje hace falta tu CV." };

    const skills = await skillContext(jobDescription, [cv.text, company].filter(Boolean).join("\n"));
    const lastFollowUp = events
        .filter((event) => event.type === "FOLLOW_UP")
        .reduce<(typeof events)[number] | null>((last, event) => (last && last.occurredAt >= event.occurredAt ? last : event), null);
    const input: FollowUpInput = {
        ...plan,
        jobTitle,
        company,
        appliedAt,
        timeZone: validTimeZone(timeZone),
        description: jobDescription,
        cvText: cv.text,
        candidateName: application.profile.user.name,
        language: detectLanguage(`${jobTitle}\n${jobDescription}`),
        previous: lastFollowUp?.note ?? null,
        missingSkills: skills?.missing,
    };

    return withWritingQuota({ profileId, userId: application.profile.userId }, QUOTA_MESSAGES, () => askForDraft(input, skills?.allowed ?? null));
}

interface Attempt {
    draft: FollowUpDraft;
    review: FollowUpReview;
    reviewInput: ReviewInput;
}

const invalidDraft = { ok: false, code: "AI_INVALID", message: "La IA devolvió un mensaje inutilizable. Probá de nuevo." } as const;

/** Le pide el mensaje a la IA y, si tiene problemas, una vez más. Se queda con el que salió mejor. */
async function askForDraft(input: FollowUpInput, allowedSkills: ReadonlySet<string> | null): Promise<ActionResult<WrittenFollowUp>> {
    let best: Attempt | null;
    try {
        best = await attempt(input, allowedSkills);
    } catch (error) {
        console.error("Follow-up draft failed:", error);
        // Respondió, pero a medias: no sirve y ocupa el lugar, como cualquier respuesta inutilizable
        if (error instanceof ProviderTruncatedError) return invalidDraft;
        return { ok: false, code: "AI_SERVICE_UNAVAILABLE", message: "La IA no respondió. Probá de nuevo en un rato." };
    }
    if (!best) return invalidDraft;

    if (hasProblems(best.review)) {
        try {
            const retry = await attempt({ ...input, fix: best.review }, allowedSkills);
            if (retry && isBetterDraft(retry.review, best.review)) best = retry;
        } catch (error) {
            console.error("Follow-up draft retry failed:", error);
        }
    }
    const { draft, review, reviewInput } = best;
    return { ok: true, data: { kind: input.kind, ...draft, warnings: generatedWarnings(review, reviewInput) } };
}

async function attempt(input: FollowUpInput, allowedSkills: ReadonlySet<string> | null): Promise<Attempt | null> {
    const { text } = await postToMcp(buildFollowUpPrompt(input), { rejectTruncated: true });
    const draft = parseFollowUp(text, input);
    if (!draft) return null;
    const reviewInput: ReviewInput = { ...input, subject: draft.subject, skills: await mentionedSkills(draft, input.jobTitle, allowedSkills) };
    return { draft, review: inspectFollowUp(draft.body, reviewInput), reviewInput };
}

/** Las tecnologías que nombra el mensaje, sin contar las del nombre del puesto; null si el diccionario no responde. */
async function mentionedSkills(draft: FollowUpDraft, jobTitle: string, allowed: ReadonlySet<string> | null): Promise<ReviewInput["skills"]> {
    if (!allowed) return null;
    try {
        return { mentioned: await detectKeywords(withoutJobTitle(draft, jobTitle)), allowed };
    } catch (error) {
        console.error("Follow-up skills not checked:", error);
        return null;
    }
}
