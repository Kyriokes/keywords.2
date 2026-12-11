import type { AiResponse } from "@/lib/ia/types";
import type { PendingApplication } from "@/store/applicationStore";

// Cómo pasa un análisis de la IA a la tarjeta de revisión. Lo usan la carga de una oferta y el reintento
// con otra IA, para que los dos tomen lo mismo del resultado.

/** Lo que la tarjeta de revisión toma de un análisis. */
export function analysisFields(analysis: AiResponse) {
    return {
        jobTitle: analysis.puesto || "Oferta Laboral",
        role: analysis.rol,
        seniority: analysis.seniority,
        detectedWords: analysis.palabrasClave.map((keyword) => keyword.nombre),
        unverifiedWords: analysis.palabrasClave.filter((keyword) => keyword.verificada === false).map((keyword) => keyword.nombre),
        provider: analysis.provider || "unknown",
    };
}

/**
 * La tarjeta después de reintentar con otra IA: todo lo que dijo la IA anterior (puesto, rol, nivel y
 * keywords) se reemplaza por el resultado nuevo, y la IA descartada no se vuelve a usar. Lo que cargó el
 * usuario (texto, links, empresa) y el estado con el que se va a guardar quedan como estaban.
 */
export function pendingAfterRetry(pending: PendingApplication, analysis: AiResponse): PendingApplication {
    const { unverifiedWords, provider, ...fromAnalysis } = analysisFields(analysis);
    return {
        ...pending,
        data: { ...pending.data, ...fromAnalysis },
        unverifiedWords,
        providerUsed: provider,
        excludedProviders: [...pending.excludedProviders, pending.providerUsed],
    };
}
