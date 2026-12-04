import { GoogleGenerativeAIAbortError, GoogleGenerativeAIRequestInputError, GoogleGenerativeAIResponseError } from "@google/generative-ai";

/** El proveedor no contestó dentro del tiempo que se le espera. */
export class ProviderTimeoutError extends Error {
    constructor(providerId: string, ms: number) {
        super(`${providerId} no respondió en ${ms / 1000} s`);
        this.name = "ProviderTimeoutError";
    }
}

/**
 * - "outage": el proveedor está caído, saturado o mal configurado (5xx, 429, red, credenciales). Se lo pausa.
 * - "timeout": no contestó a tiempo. Puede ser el proveedor o un prompt muy largo: uno solo no alcanza para pausarlo.
 * - "request": rechazó este pedido en particular (contenido bloqueado, prompt demasiado grande). No es culpa suya.
 */
export type ProviderErrorKind = "outage" | "timeout" | "request";

// Códigos con los que un proveedor rechaza el pedido por su contenido o su tamaño
const REQUEST_STATUSES = new Set([400, 413, 422]);

function statusOf(error: unknown): number | null {
    if (!error || typeof error !== "object") return null;
    // Cada SDK lo expone distinto: groq/openai/gemini `status`, mistral/cohere `statusCode`, otros la respuesta entera
    const source = error as { status?: unknown; statusCode?: unknown; response?: { status?: unknown }; httpResponse?: { status?: unknown } };
    for (const value of [source.status, source.statusCode, source.response?.status, source.httpResponse?.status]) {
        if (typeof value === "number" && Number.isInteger(value)) return value;
    }
    return null;
}

export function classifyProviderError(error: unknown): ProviderErrorKind {
    const name = error instanceof Error ? error.name : "";

    if (error instanceof ProviderTimeoutError || name === "AbortError" || /timeout/i.test(name)) return "timeout";
    // El SDK de Gemini no asigna `name` en sus errores (vale "Error"): hay que reconocerlos por la clase
    if (error instanceof GoogleGenerativeAIAbortError) return "timeout";
    // Gemini lanza el primero al leer una respuesta que bloqueó por seguridad (el modelo sí contestó) y el segundo
    // cuando el contenido del pedido no es válido, antes de mandarlo
    if (error instanceof GoogleGenerativeAIResponseError || error instanceof GoogleGenerativeAIRequestInputError) return "request";

    const status = statusOf(error);
    if (status === 408) return "timeout";
    if (status !== null && REQUEST_STATUSES.has(status)) return "request";

    // Ante la duda se lo trata como caído: es lo que evita seguir mandándole pedidos a un proveedor roto
    return "outage";
}
