import { GoogleGenerativeAIAbortError, GoogleGenerativeAIFetchError, GoogleGenerativeAIRequestInputError, GoogleGenerativeAIResponseError } from "@google/generative-ai";
import { describe, expect, it } from "vitest";

import { ProviderTimeoutError, classifyProviderError, retryAfterMsOf } from "./classifyProviderError";

const withStatus = (status: number, message = "falló") => Object.assign(new Error(message), { status });
const named = (name: string, message = "falló") => Object.assign(new Error(message), { name });

describe("classifyProviderError", () => {
    it("5xx y errores de credenciales o modelo son caída del proveedor", () => {
        for (const status of [500, 502, 503, 504, 401, 403, 404]) {
            expect(classifyProviderError(withStatus(status))).toBe("outage");
        }
    });

    it("un 429 es el límite de pedidos de esa key, no una caída", () => {
        expect(classifyProviderError(withStatus(429))).toBe("rate_limit");
        expect(classifyProviderError(Object.assign(new Error("x"), { statusCode: 429 }))).toBe("rate_limit");
    });

    it("400, 413 y 422 son culpa del pedido, no del proveedor", () => {
        for (const status of [400, 413, 422]) {
            expect(classifyProviderError(withStatus(status))).toBe("request");
        }
    });

    it("lee el código también de statusCode y de response.status", () => {
        expect(classifyProviderError(Object.assign(new Error("x"), { statusCode: 413 }))).toBe("request");
        expect(classifyProviderError(Object.assign(new Error("x"), { response: { status: 503 } }))).toBe("outage");
    });

    it("un bloqueo de contenido de Gemini es culpa del pedido", () => {
        // Con la clase real del SDK: no asigna `name` (vale "Error") ni trae código HTTP
        const blocked = new GoogleGenerativeAIResponseError("Candidate was blocked due to SAFETY", { promptFeedback: { blockReason: "SAFETY" } } as never);
        expect(blocked.name).toBe("Error");
        expect(classifyProviderError(blocked)).toBe("request");
    });

    it("un pedido que el SDK de Gemini rechaza antes de mandarlo es culpa del pedido", () => {
        expect(classifyProviderError(new GoogleGenerativeAIRequestInputError("contenido inválido"))).toBe("request");
    });

    it("los errores HTTP de Gemini se clasifican por su código", () => {
        expect(classifyProviderError(new GoogleGenerativeAIFetchError("saturado", 503, "Service Unavailable"))).toBe("outage");
        expect(classifyProviderError(new GoogleGenerativeAIFetchError("cuota", 429, "Too Many Requests"))).toBe("rate_limit");
        expect(classifyProviderError(new GoogleGenerativeAIFetchError("inválido", 400, "Bad Request"))).toBe("request");
        // Sin código es un fallo de red
        expect(classifyProviderError(new GoogleGenerativeAIFetchError("fetch failed"))).toBe("outage");
    });

    it("un pedido abortado por el SDK de Gemini es un timeout", () => {
        expect(classifyProviderError(new GoogleGenerativeAIAbortError("Request aborted"))).toBe("timeout");
    });

    it("los timeouts se distinguen de la caída", () => {
        expect(classifyProviderError(new ProviderTimeoutError("groq", 30_000))).toBe("timeout");
        expect(classifyProviderError(named("AbortError"))).toBe("timeout");
        expect(classifyProviderError(named("APIConnectionTimeoutError"))).toBe("timeout");
        expect(classifyProviderError(withStatus(408))).toBe("timeout");
    });

    it("un error de red o desconocido cuenta como caída", () => {
        expect(classifyProviderError(new TypeError("fetch failed"))).toBe("outage");
        expect(classifyProviderError(named("APIConnectionError", "Connection error."))).toBe("outage");
        expect(classifyProviderError("algo raro")).toBe("outage");
    });
});

describe("retryAfterMsOf", () => {
    const NOW = new Date("2026-03-09T15:00:00.000Z");
    const withHeaders = (headers: unknown) => Object.assign(new Error("429 Too Many Requests"), { status: 429, headers });

    it("lee los segundos de Retry-After de los errores de los SDK (Headers)", () => {
        expect(retryAfterMsOf(withHeaders(new Headers({ "Retry-After": "7" })))).toBe(7_000);
        expect(retryAfterMsOf(withHeaders(new Headers({ "retry-after": "1.5" })))).toBe(1_500);
    });

    it("prefiere retry-after-ms cuando el proveedor lo manda", () => {
        expect(retryAfterMsOf(withHeaders(new Headers({ "retry-after-ms": "250", "retry-after": "7" })))).toBe(250);
    });

    it("acepta los encabezados como objeto plano y en la respuesta cruda", () => {
        expect(retryAfterMsOf(withHeaders({ "Retry-After": "3" }))).toBe(3_000);
        expect(retryAfterMsOf(Object.assign(new Error("x"), { statusCode: 429, rawResponse: { headers: new Headers({ "retry-after": "4" }) } }))).toBe(4_000);
        expect(retryAfterMsOf(Object.assign(new Error("x"), { response: { status: 429, headers: new Headers({ "retry-after": "5" }) } }))).toBe(5_000);
    });

    it("entiende Retry-After como fecha", () => {
        const at = new Date(NOW.getTime() + 20_000).toUTCString();
        expect(retryAfterMsOf(withHeaders(new Headers({ "retry-after": at })), NOW.getTime())).toBe(20_000);
    });

    it("lee la espera que Gemini manda en el detalle del error", () => {
        const error = new GoogleGenerativeAIFetchError("cuota", 429, "Too Many Requests", [
            { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "30s" },
        ]);
        expect(retryAfterMsOf(error)).toBe(30_000);
    });

    it("sin dato, o con un dato que no se entiende, devuelve null", () => {
        expect(retryAfterMsOf(withStatus(429))).toBeNull();
        expect(retryAfterMsOf(withHeaders(new Headers({ "retry-after": "pronto" })))).toBeNull();
        expect(retryAfterMsOf(withHeaders(new Headers({ "retry-after": "-5" })))).toBeNull();
        expect(retryAfterMsOf("algo raro")).toBeNull();
        expect(retryAfterMsOf(null)).toBeNull();
    });
});
