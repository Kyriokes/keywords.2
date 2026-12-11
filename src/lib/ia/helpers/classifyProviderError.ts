import { GoogleGenerativeAIAbortError, GoogleGenerativeAIRequestInputError, GoogleGenerativeAIResponseError } from "@google/generative-ai";
import Groq from "groq-sdk";
import OpenAI from "openai";

/** El proveedor no contestó dentro del tiempo que se le espera. */
export class ProviderTimeoutError extends Error {
    constructor(providerId: string, ms: number) {
        super(`${providerId} no respondió en ${ms / 1000} s`);
        this.name = "ProviderTimeoutError";
    }
}

/**
 * El proveedor respondió, pero el texto quedó cortado por llegar al máximo de tokens de salida y quien lo
 * pidió necesita el texto entero (un JSON a medias no se puede leer).
 */
export class ProviderTruncatedError extends Error {
    constructor(providerId: string) {
        super(`${providerId} devolvió la respuesta cortada`);
        this.name = "ProviderTruncatedError";
    }
}

/**
 * - "outage": el proveedor está caído o mal configurado (5xx, red, credenciales). Se lo pausa.
 * - "rate_limit": la key llegó a su límite de pedidos (429). El proveedor anda: alcanza con esperar un momento.
 * - "timeout": no contestó a tiempo. Puede ser el proveedor o un prompt muy largo: uno solo no alcanza para pausarlo.
 * - "request": rechazó este pedido en particular (contenido bloqueado, prompt demasiado grande). No es culpa suya.
 */
export type ProviderErrorKind = "outage" | "rate_limit" | "timeout" | "request";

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

// Clases con las que los SDK de OpenAI y Groq avisan que el pedido venció o se abortó
const SDK_TIMEOUT_ERRORS: unknown[] = [
    OpenAI.APIConnectionTimeoutError,
    OpenAI.APIUserAbortError,
    Groq.APIConnectionTimeoutError,
    Groq.APIUserAbortError,
];

export function classifyProviderError(error: unknown): ProviderErrorKind {
    const name = error instanceof Error ? error.name : "";

    if (error instanceof ProviderTimeoutError || name === "AbortError" || /timeout/i.test(name)) return "timeout";
    // El SDK de Gemini no asigna `name` en sus errores (vale "Error"): hay que reconocerlos por la clase
    if (error instanceof GoogleGenerativeAIAbortError) return "timeout";
    // Los de OpenAI y Groq tampoco (los usan Groq, Cerebras, DeepSeek y OpenRouter): el pedido venció o se abortó
    if (SDK_TIMEOUT_ERRORS.some((type) => typeof type === "function" && error instanceof type)) return "timeout";
    // Gemini lanza el primero al leer una respuesta que bloqueó por seguridad (el modelo sí contestó) y el segundo
    // cuando el contenido del pedido no es válido, antes de mandarlo
    if (error instanceof GoogleGenerativeAIResponseError || error instanceof GoogleGenerativeAIRequestInputError) return "request";

    const status = statusOf(error);
    if (status === 408) return "timeout";
    if (status === 429) return "rate_limit";
    if (status !== null && REQUEST_STATUSES.has(status)) return "request";

    // Ante la duda se lo trata como caído: es lo que evita seguir mandándole pedidos a un proveedor roto
    return "outage";
}

function headerOf(headers: unknown, name: string): string | null {
    if (!headers || typeof headers !== "object") return null;
    if (headers instanceof Headers) return headers.get(name);
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === name && typeof value === "string") return value;
    }
    return null;
}

const positive = (ms: number): number | null => (Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null);

/**
 * Cuánto pidió esperar el proveedor al rechazar el pedido por límite, en milisegundos; null si no lo dijo.
 * Cada SDK deja los encabezados en otro lugar, y Gemini manda la espera en el detalle del error.
 */
export function retryAfterMsOf(error: unknown, now: number = Date.now()): number | null {
    if (!error || typeof error !== "object") return null;
    const source = error as {
        headers?: unknown;
        response?: { headers?: unknown };
        rawResponse?: { headers?: unknown };
        errorDetails?: unknown;
    };

    for (const headers of [source.headers, source.response?.headers, source.rawResponse?.headers]) {
        const millis = headerOf(headers, "retry-after-ms");
        if (millis !== null && millis.trim() !== "") {
            const value = positive(Number(millis));
            if (value !== null) return value;
        }

        const retryAfter = headerOf(headers, "retry-after");
        if (retryAfter === null || retryAfter.trim() === "") continue;
        // Segundos o una fecha HTTP
        const seconds = Number(retryAfter);
        if (!Number.isNaN(seconds)) return positive(seconds * 1000);
        const date = Date.parse(retryAfter);
        return Number.isNaN(date) ? null : positive(date - now);
    }

    if (Array.isArray(source.errorDetails)) {
        for (const detail of source.errorDetails) {
            const delay = (detail as { retryDelay?: unknown } | null)?.retryDelay;
            const match = typeof delay === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(delay) : null;
            if (match) return positive(Number(match[1]) * 1000);
        }
    }
    return null;
}

/**
 * Qué le pasó al proveedor, dicho con palabras propias y con el código HTTP cuando lo hay. El mensaje del SDK
 * no se muestra ni se devuelve: puede traer parte de la key, el id de la organización o detalles internos.
 * El error entero queda en el log del servidor.
 */
export function describeProviderError(error: unknown): string {
    const kind = classifyProviderError(error);
    if (kind === "timeout") return "No respondió a tiempo";
    if (kind === "rate_limit") return "Llegó al límite de pedidos (429)";

    const status = statusOf(error);
    if (status === null) return kind === "request" ? "El proveedor rechazó el pedido" : "No se pudo conectar con el proveedor";
    if (status === 401 || status === 403) return `Credenciales rechazadas: revisá la API key (${status})`;
    if (status === 402) return "Sin saldo o plan vencido (402)";
    if (status === 404) return "Modelo o dirección no encontrados (404)";
    if (kind === "request") return `El proveedor rechazó el pedido (${status})`;
    if (status >= 500) return `El proveedor respondió con un error interno (${status})`;
    return `El proveedor respondió con un error (${status})`;
}
