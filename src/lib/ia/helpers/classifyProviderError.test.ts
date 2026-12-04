import { GoogleGenerativeAIAbortError, GoogleGenerativeAIFetchError, GoogleGenerativeAIRequestInputError, GoogleGenerativeAIResponseError } from "@google/generative-ai";
import { describe, expect, it } from "vitest";

import { ProviderTimeoutError, classifyProviderError } from "./classifyProviderError";

const withStatus = (status: number, message = "falló") => Object.assign(new Error(message), { status });
const named = (name: string, message = "falló") => Object.assign(new Error(message), { name });

describe("classifyProviderError", () => {
    it("5xx, 429 y errores de credenciales o modelo son caída del proveedor", () => {
        for (const status of [500, 502, 503, 504, 429, 401, 403, 404]) {
            expect(classifyProviderError(withStatus(status))).toBe("outage");
        }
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
        expect(classifyProviderError(new GoogleGenerativeAIFetchError("cuota", 429, "Too Many Requests"))).toBe("outage");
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
