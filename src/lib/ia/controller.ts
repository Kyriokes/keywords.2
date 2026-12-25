'use server';

import { postToMcp } from "./client";
import tryParseJsonFromText from "./helpers/tryParseJsonFromText";
import validateAiResponse, { limitAiResponse } from "./helpers/validateAiResponse";
import { buildPromptManual, buildPromptAuto } from "./helpers/buildPrompt";
import { limitExcludedProviders } from "./helpers/limitExcludedProviders";
import { ProviderTruncatedError } from "./helpers/classifyProviderError";
import type { AiResponse, ProcessJobResult } from "./types";
import { auth } from "@/auth";
import prisma from "@/lib/prisma";
import { providerManager } from "./providerManager";
import { isProviderConfigured } from "./providers/factory";
import { PROVIDER_IDS } from "./providers/ids";
import { standardizeOfferKeywords } from "@/lib/keywords/dictionary";
import { classifyJobTitle } from "@/lib/positions/dictionary";
import { guardPosting, visibleText } from "@/lib/ingest/postingGuard";
import { checkAndConsumeQuota, refundQuota } from "@/lib/quota.service";
import { isRateLimitedShared } from "@/lib/rateLimit";
import { LIMITS } from "@/lib/validation";

// Intentos de análisis por usuario y por hora, salgan bien o mal. La cuota diaria se devuelve cuando
// la IA no responde; este tope no, así un pedido armado para fallar no se puede repetir sin límite.
const ANALYSIS_ATTEMPTS_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;
// Y por minuto: los proveedores limitan los pedidos por minuto y los comparten todos los usuarios,
// así que la ráfaga de uno solo no tiene que alcanzar para agotarlos
const ANALYSIS_ATTEMPTS_PER_MINUTE = 5;
const MINUTE_MS = 60 * 1000;

export async function processJobApplication(
    rawTitle: string,
    rawDescription: string,
    opts?: {
        autoSelect?: boolean;
        excludeProviders?: string[];
    }
): Promise<ProcessJobResult> {

    // ─── 1. AUTENTICACIÓN ────────────────────────────────────────────────────
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) {
        return { ok: false, code: "UNAUTHENTICATED" };
    }

    // ─── 2. VALIDAR ENTRADA (antes de gastar quota o tokens de IA) ──────────
    if (typeof rawTitle !== "string" || typeof rawDescription !== "string") return { ok: false, code: "INVALID_INPUT" };
    // El aviso pegado llega acá antes que a la base: se le saca lo que no se ve, y los topes se miden sobre lo que queda
    const jobTitle = visibleText(rawTitle);
    const jobDescription = guardPosting(rawDescription, "text").text;
    if (!jobDescription.trim() || jobTitle.length > LIMITS.title || jobDescription.length > LIMITS.jobDescription) {
        return { ok: false, code: "INVALID_INPUT" };
    }

    // La lista la manda el cliente: se acota para que no pueda elegir qué proveedor lo atiende
    const excludeProviders = limitExcludedProviders(
        opts?.excludeProviders,
        PROVIDER_IDS.filter((id) => id !== "ollama" && isProviderConfigured(id))
    );

    // ─── 2b. TOPE DE INTENTOS (independiente del resultado) ─────────────────
    if (
        (await isRateLimitedShared(`analyze:${userId}`, ANALYSIS_ATTEMPTS_PER_HOUR, HOUR_MS)) ||
        (await isRateLimitedShared(`analyze-burst:${userId}`, ANALYSIS_ATTEMPTS_PER_MINUTE, MINUTE_MS))
    ) {
        return { ok: false, code: "RATE_LIMITED" };
    }

    // ─── 3. VERIFICAR Y CONSUMIR QUOTA ──────────────────────────────────────
    const quotaResult = await checkAndConsumeQuota(userId);

    if (!quotaResult.allowed) {
        if (quotaResult.reason === "QUOTA_EXCEEDED") {
            return {
                ok: false,
                code: "QUOTA_EXCEEDED",
                usedToday: quotaResult.usedToday,
                limit: quotaResult.limit,
                resetsAt: quotaResult.resetsAt,
            };
        }
        return { ok: false, code: "UNAUTHENTICATED" };
    }

    // ─── 4. LLAMADA A LA IA ─────────────────────────────────────────────────
    const combined = `${jobTitle}\n\n${jobDescription}`;
    const prompt = opts?.autoSelect
        ? buildPromptAuto(combined)
        : buildPromptManual(combined);

    let raw: string;
    let providerId: string;
    try {
        // El análisis es un JSON: cortado por el máximo de salida no se puede leer, así que no sirve
        ({ text: raw, providerId } = await postToMcp(prompt, { excludeProviders, rejectTruncated: true }));
    } catch (err) {
        console.error("AI controller: Error connecting to AI service:", err);

        // Ningún proveedor llegó a dar una respuesta entera: se le devuelve el análisis descontado.
        // Repetirlo gratis no sale: los intentos por hora y por minuto se cuentan igual.
        if (quotaResult.consumed) {
            await refundQuota(userId, quotaResult.consumedAt).catch((e) => console.error("Error refunding quota:", e));
        }
        // Si la respuesta quedó cortada, el servicio anda: lo que no entra es esta oferta
        return { ok: false, code: err instanceof ProviderTruncatedError ? "AI_TRUNCATED" : "AI_SERVICE_UNAVAILABLE" };
    }

    // Desde acá la IA ya respondió entero y el análisis queda cobrado aunque la respuesta no sirva:
    // el texto de la oferta lo controla el usuario y puede forzar una respuesta inválida.
    let data: AiResponse;
    try {
        const parsed = tryParseJsonFromText(raw);
        if (!validateAiResponse(parsed)) throw new Error("schema mismatch");

        data = limitAiResponse(parsed);
        data.provider = providerId;
    } catch (err) {
        console.error("AI controller: Invalid AI response:", err);
        return { ok: false, code: "AI_INVALID" };
    }

    // ─── 5. ESTANDARIZAR CONTRA EL DICCIONARIO ──────────────────────────
    // Si falla, el usuario igual recibe lo que devolvió la IA; al guardar se vuelve a intentar.
    try {
        data.palabrasClave = await standardizeOfferKeywords(
            data.palabrasClave,
            jobDescription,
            LIMITS.applicationKeywords
        );
        if (data.puesto) {
            const classified = await classifyJobTitle(data.puesto);
            data.rol = classified.roleName ?? undefined;
            data.seniority = classified.seniority ?? undefined;
        }
    } catch (e) {
        console.error("Error standardizing keywords:", e);
    }

    // ─── 6. PERSISTIR STATS ─────────────────────────────────────────────
    // Se espera a que termine: el feedback posterior solo cuenta contra generaciones registradas.
    try {
        const profile = await prisma.profile.findUnique({
            where: { userId },
            select: { id: true }
        });
        if (profile) {
            await providerManager.persistGeneration(profile.id, providerId);
        }
    } catch (e) {
        console.error("Error logging stats:", e);
    }

    return { ok: true, data };
}
