import { GoogleGenerativeAIResponseError } from "@google/generative-ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const providers = vi.hoisted(() => ({ getAiProvider: vi.fn() }));
vi.mock("./providers/factory", () => providers);
const manager = vi.hoisted(() => ({
    providerManager: { logGeneration: vi.fn(), reportFailure: vi.fn(), reportTimeout: vi.fn(), reportRateLimit: vi.fn() },
}));
vi.mock("./providerManager", () => manager);

import { PROVIDER_TIMEOUT_MS, postToMcp } from "./client";

const provider = (id: string, generate: () => Promise<string>) => ({ id, name: id, generate, checkHealth: vi.fn() });
const never = () => new Promise<string>(() => {});
const failWith = (error: unknown) => async () => {
    throw error;
};
const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });

beforeEach(() => {
    providers.getAiProvider.mockReset();
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("postToMcp", () => {
    it("si un proveedor no responde a tiempo, prueba con otro y lo anota como timeout, no como caída", async () => {
        providers.getAiProvider
            .mockReturnValueOnce(provider("groq", never))
            .mockReturnValueOnce(provider("gemini", async () => "listo"));

        const pending = postToMcp("prompt");
        await vi.advanceTimersByTimeAsync(PROVIDER_TIMEOUT_MS + 1);

        await expect(pending).resolves.toEqual({ text: "listo", providerId: "gemini" });
        expect(manager.providerManager.reportTimeout).toHaveBeenCalledWith("groq", expect.stringContaining("no respondió"));
        expect(manager.providerManager.reportFailure).not.toHaveBeenCalled();
        expect(providers.getAiProvider).toHaveBeenLastCalledWith(["groq"]);
    });

    it("si ninguno responde, termina con error en vez de quedarse esperando", async () => {
        providers.getAiProvider.mockImplementation((exclude: string[]) => provider(`p${exclude.length}`, never));

        const pending = postToMcp("prompt");
        const outcome = expect(pending).rejects.toThrow();
        await vi.advanceTimersByTimeAsync(10 * PROVIDER_TIMEOUT_MS);

        await outcome;
    });

    it("un 5xx pausa al proveedor y prueba con otro", async () => {
        providers.getAiProvider
            .mockReturnValueOnce(provider("groq", failWith(httpError(503, "503 Service Unavailable"))))
            .mockReturnValueOnce(provider("gemini", async () => "listo"));

        await expect(postToMcp("prompt")).resolves.toEqual({ text: "listo", providerId: "gemini" });
        expect(manager.providerManager.reportFailure).toHaveBeenCalledWith("groq", "503 Service Unavailable");
    });

    it("un 429 no cuenta como caída: avisa el límite con la espera que pidió el proveedor y prueba con otro", async () => {
        const limited = Object.assign(httpError(429, "429 Too Many Requests"), { headers: new Headers({ "retry-after": "8" }) });
        providers.getAiProvider
            .mockReturnValueOnce(provider("cerebras", failWith(limited)))
            .mockReturnValueOnce(provider("groq", failWith(httpError(429, "429 Too Many Requests"))))
            .mockReturnValueOnce(provider("gemini", async () => "listo"));

        await expect(postToMcp("prompt")).resolves.toEqual({ text: "listo", providerId: "gemini" });
        expect(manager.providerManager.reportRateLimit).toHaveBeenCalledWith("cerebras", "429 Too Many Requests", 8_000);
        expect(manager.providerManager.reportRateLimit).toHaveBeenCalledWith("groq", "429 Too Many Requests", null);
        expect(manager.providerManager.reportFailure).not.toHaveBeenCalled();
        expect(providers.getAiProvider).toHaveBeenLastCalledWith(["cerebras", "groq"]);
    });

    it("un error de red pausa al proveedor", async () => {
        providers.getAiProvider
            .mockReturnValueOnce(provider("groq", failWith(new TypeError("fetch failed"))))
            .mockReturnValueOnce(provider("gemini", async () => "listo"));

        await postToMcp("prompt");

        expect(manager.providerManager.reportFailure).toHaveBeenCalledWith("groq", "fetch failed");
    });

    it("un prompt rechazado (400, 413 o bloqueo de contenido) no pausa a nadie y prueba con el siguiente", async () => {
        // La clase real del SDK: es lo que lanza response.text() cuando Gemini bloquea la respuesta por seguridad
        const blocked = new GoogleGenerativeAIResponseError("Candidate was blocked due to SAFETY", { promptFeedback: { blockReason: "SAFETY" } } as never);
        providers.getAiProvider
            .mockReturnValueOnce(provider("gemini", failWith(blocked)))
            .mockReturnValueOnce(provider("groq", failWith(httpError(413, "413 Request too large"))))
            .mockReturnValueOnce(provider("mistral", failWith(httpError(400, "400 Bad Request"))))
            .mockReturnValueOnce(provider("cohere", async () => "listo"));

        await expect(postToMcp("prompt")).resolves.toEqual({ text: "listo", providerId: "cohere" });
        expect(manager.providerManager.reportFailure).not.toHaveBeenCalled();
        expect(manager.providerManager.reportTimeout).not.toHaveBeenCalled();
        expect(providers.getAiProvider).toHaveBeenLastCalledWith(["gemini", "groq", "mistral"]);
    });
});
