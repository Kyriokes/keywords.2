import { describe, expect, it } from "vitest";

import { limitExcludedProviders } from "./limitExcludedProviders";

const ALL = ["groq", "gemini", "deepseek", "openrouter", "huggingface", "cerebras", "mistral", "cohere"];

describe("limitExcludedProviders", () => {
    it("deja pasar lo que manda el reintento de la UI: el proveedor rechazado", () => {
        expect(limitExcludedProviders(["groq"], ALL)).toEqual(["groq"]);
        expect(limitExcludedProviders(["groq", "gemini"], ALL)).toEqual(["groq", "gemini"]);
    });

    it("no permite excluir a todos menos uno: se queda con los últimos rechazados", () => {
        const result = limitExcludedProviders(ALL.slice(0, 7), ALL);

        expect(result).toEqual(["huggingface", "cerebras", "mistral"]);
    });

    it("ignora valores que no son proveedores, repetidos y proveedores sin configurar", () => {
        expect(limitExcludedProviders(["groq", "groq", "inventado", 7, null, "cohere"], ["groq", "gemini", "mistral"])).toEqual(["groq"]);
        expect(limitExcludedProviders("groq", ALL)).toEqual([]);
        expect(limitExcludedProviders(undefined, ALL)).toEqual([]);
    });

    it("con pocos proveedores configurados siempre quedan al menos dos para elegir", () => {
        expect(limitExcludedProviders(["groq", "gemini", "mistral"], ["groq", "gemini", "mistral", "cohere"])).toEqual(["gemini", "mistral"]);
        expect(limitExcludedProviders(["groq", "gemini"], ["groq", "gemini", "mistral"])).toEqual(["gemini"]);
    });

    it("con dos configurados el reintento todavía puede pedir el otro", () => {
        expect(limitExcludedProviders(["groq"], ["groq", "gemini"])).toEqual(["groq"]);
    });

    it("Ollama se puede excluir sin gastar lugar: es el último recurso, no cambia cuál se elige", () => {
        expect(limitExcludedProviders(["ollama", "groq", "gemini", "mistral"], ALL)).toEqual(["groq", "gemini", "mistral", "ollama"]);
    });
});
