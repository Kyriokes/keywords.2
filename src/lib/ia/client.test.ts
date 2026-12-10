import { GoogleGenerativeAIResponseError } from "@google/generative-ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const providers = vi.hoisted(() => ({ getAiProvider: vi.fn() }));
vi.mock("./providers/factory", () => providers);
const manager = vi.hoisted(() => ({
    providerManager: { logGeneration: vi.fn(), reportFailure: vi.fn(), reportTimeout: vi.fn(), reportRateLimit: vi.fn() },
}));
vi.mock("./providerManager", () => manager);

import { PROVIDER_TIMEOUT_MS, TOTAL_TIMEOUT_MS, postToMcp } from "./client";

import { ProviderTruncatedError } from "./helpers/classifyProviderError";

type Generate = (prompt: string, opts?: { signal?: AbortSignal }) => Promise<string>;
// `generate` devuelve el texto; `truncated` dice si el proveedor lo entregó cortado por el máximo de tokens
const provider = (id: string, generate: Generate, truncated = false) => ({
    id,
    name: id,
    generate: async (prompt: string, opts?: { signal?: AbortSignal }) => ({ text: await generate(prompt, opts), truncated }),
    checkHealth: vi.fn(),
});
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

    it("al vencer el tiempo le corta el pedido al proveedor, para que no siga generando", async () => {
        const signals: AbortSignal[] = [];
        const hanging: Generate = (_prompt, opts) => {
            if (opts?.signal) signals.push(opts.signal);
            return never();
        };
        providers.getAiProvider
            .mockReturnValueOnce(provider("groq", hanging))
            .mockReturnValueOnce(provider("gemini", async () => "listo"));

        const pending = postToMcp("prompt");
        await vi.advanceTimersByTimeAsync(PROVIDER_TIMEOUT_MS - 1);
        expect(signals).toHaveLength(1);
        expect(signals[0].aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(2);

        await expect(pending).resolves.toEqual({ text: "listo", providerId: "gemini" });
        expect(signals[0].aborted).toBe(true);
    });

    it("un pedido que respondió a tiempo no se corta", async () => {
        let signal: AbortSignal | undefined;
        providers.getAiProvider.mockReturnValueOnce(
            provider("groq", async (_prompt, opts) => {
                signal = opts?.signal;
                return "listo";
            })
        );

        await postToMcp("prompt");
        await vi.advanceTimersByTimeAsync(2 * PROVIDER_TIMEOUT_MS);

        expect(signal?.aborted).toBe(false);
    });

    it("el pedido completo, con todos sus intentos, no pasa del tiempo total", async () => {
        const started: number[] = [];
        const signals: AbortSignal[] = [];
        providers.getAiProvider.mockImplementation((exclude: string[]) =>
            provider(`p${exclude.length}`, (_prompt, opts) => {
                started.push(Date.now());
                if (opts?.signal) signals.push(opts.signal);
                return never();
            })
        );
        const begin = Date.now();

        const pending = postToMcp("prompt");
        let endedAt = 0;
        const outcome = pending.catch(() => {
            endedAt = Date.now();
        });
        await vi.advanceTimersByTimeAsync(10 * PROVIDER_TIMEOUT_MS);
        await outcome;

        expect(endedAt - begin).toBeLessThanOrEqual(TOTAL_TIMEOUT_MS);
        expect(TOTAL_TIMEOUT_MS).toBeLessThan(60_000);
        // Ningún pedido queda corriendo después de terminar
        expect(signals.length).toBe(started.length);
        expect(signals.every((signal) => signal.aborted)).toBe(true);
    });

    it("un intento recortado por el tiempo total no se le anota al proveedor como timeout", async () => {
        providers.getAiProvider.mockImplementation((exclude: string[]) => provider(`p${exclude.length}`, never));

        const outcome = postToMcp("prompt").catch(() => {});
        await vi.advanceTimersByTimeAsync(10 * PROVIDER_TIMEOUT_MS);
        await outcome;

        // Solo el primero tuvo el tiempo entero
        expect(manager.providerManager.reportTimeout).toHaveBeenCalledTimes(1);
        expect(manager.providerManager.reportTimeout).toHaveBeenCalledWith("p0", expect.stringContaining("no respondió"));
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

    it("una respuesta cortada se entrega igual si quien llama no necesita el texto entero", async () => {
        providers.getAiProvider.mockReturnValueOnce(provider("groq", async () => "Hola equipo, les escribo porque", true));

        await expect(postToMcp("prompt")).resolves.toEqual({ text: "Hola equipo, les escribo porque", providerId: "groq" });
        expect(manager.providerManager.logGeneration).toHaveBeenCalledWith("groq");
    });

    it("si hace falta el texto entero, una respuesta cortada cuenta como intento fallido: prueba con otro sin pausar a nadie", async () => {
        providers.getAiProvider
            .mockReturnValueOnce(provider("groq", async () => '{ "palabrasClave": [', true))
            .mockReturnValueOnce(provider("gemini", async () => "listo"));

        await expect(postToMcp("prompt", { rejectTruncated: true })).resolves.toEqual({ text: "listo", providerId: "gemini" });
        expect(providers.getAiProvider).toHaveBeenLastCalledWith(["groq"]);
        expect(manager.providerManager.reportFailure).not.toHaveBeenCalled();
        expect(manager.providerManager.reportTimeout).not.toHaveBeenCalled();
        expect(manager.providerManager.reportRateLimit).not.toHaveBeenCalled();
        expect(manager.providerManager.logGeneration).toHaveBeenCalledTimes(1);
        expect(manager.providerManager.logGeneration).toHaveBeenCalledWith("gemini");
    });

    it("si ninguno entregó el texto entero, el error dice que la respuesta quedó cortada", async () => {
        providers.getAiProvider
            .mockReturnValueOnce(provider("groq", async () => '{ "palabrasClave": [', true))
            .mockReturnValueOnce(provider("gemini", failWith(httpError(503, "503 Service Unavailable"))))
            .mockReturnValueOnce(provider("ollama", failWith(new TypeError("fetch failed"))));

        await expect(postToMcp("prompt", { rejectTruncated: true })).rejects.toBeInstanceOf(ProviderTruncatedError);
    });
});
