import { GoogleGenerativeAIAbortError, GoogleGenerativeAIFetchError, GoogleGenerativeAIRequestInputError, GoogleGenerativeAIResponseError } from "@google/generative-ai";
import Groq from "groq-sdk";
import OpenAI from "openai";
import { describe, expect, it } from "vitest";

import { ProviderTimeoutError, classifyProviderError, describeProviderError, retryAfterMsOf } from "./classifyProviderError";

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

    it("los timeouts y abortos de los SDK de OpenAI y Groq son timeouts, aunque no lo digan en el nombre", () => {
        // Con las clases reales: su `name` vale "Error"
        const errors = [new OpenAI.APIConnectionTimeoutError(), new OpenAI.APIUserAbortError(), new Groq.APIConnectionTimeoutError(), new Groq.APIUserAbortError()];
        for (const error of errors) {
            expect(classifyProviderError(error)).toBe("timeout");
            expect(describeProviderError(error)).toBe("No respondió a tiempo");
        }
        // Un error de conexión que no es por tiempo sigue siendo caída
        expect(classifyProviderError(new OpenAI.APIConnectionError({ message: "ECONNREFUSED" }))).toBe("outage");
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

describe("describeProviderError", () => {
    const RAW = "Incorrect API key provided: sk-secreto. Organization org_123 in project proj_456";

    it("nunca repite el mensaje del proveedor: puede traer la key, la organización o datos internos", () => {
        const errors = [withStatus(401, RAW), withStatus(429, RAW), withStatus(500, RAW), withStatus(400, RAW), withStatus(418, RAW), new TypeError(RAW), named("AbortError", RAW), RAW];
        for (const error of errors) {
            const text = describeProviderError(error);
            expect(text).not.toContain("sk-secreto");
            expect(text).not.toContain("org_123");
            expect(text.length).toBeGreaterThan(0);
        }
    });

    it("dice qué pasó según el tipo de error, con el código cuando lo hay", () => {
        expect(describeProviderError(withStatus(401))).toBe("Credenciales rechazadas: revisá la API key (401)");
        expect(describeProviderError(withStatus(403))).toBe("Credenciales rechazadas: revisá la API key (403)");
        expect(describeProviderError(withStatus(402))).toBe("Sin saldo o plan vencido (402)");
        expect(describeProviderError(withStatus(404))).toBe("Modelo o dirección no encontrados (404)");
        expect(describeProviderError(withStatus(429))).toBe("Llegó al límite de pedidos (429)");
        expect(describeProviderError(withStatus(503))).toBe("El proveedor respondió con un error interno (503)");
        expect(describeProviderError(withStatus(400))).toBe("El proveedor rechazó el pedido (400)");
        expect(describeProviderError(new ProviderTimeoutError("groq", 30_000))).toBe("No respondió a tiempo");
        expect(describeProviderError(new TypeError("fetch failed"))).toBe("No se pudo conectar con el proveedor");
    });
});

