import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Los SDK se reemplazan por clases mínimas que anotan con qué opciones se crea el cliente y con qué
// argumentos se le pide cada respuesta: es lo que decide si un pedido se puede cortar o se reintenta solo
const sdk = vi.hoisted(() => ({
    groq: { options: [] as unknown[], create: vi.fn() },
    openai: { options: [] as unknown[], create: vi.fn() },
    mistral: { options: [] as unknown[], complete: vi.fn() },
    cohere: { chat: vi.fn() },
    huggingface: { chatCompletion: vi.fn() },
    gemini: { generateContent: vi.fn() },
}));

vi.mock("groq-sdk", () => ({
    default: class {
        chat = { completions: { create: sdk.groq.create } };
        constructor(options: unknown) {
            sdk.groq.options.push(options);
        }
    },
}));
vi.mock("openai", () => ({
    default: class {
        chat = { completions: { create: sdk.openai.create } };
        constructor(options: unknown) {
            sdk.openai.options.push(options);
        }
    },
}));
vi.mock("@mistralai/mistralai", () => ({
    Mistral: class {
        chat = { complete: sdk.mistral.complete };
        constructor(options: unknown) {
            sdk.mistral.options.push(options);
        }
    },
}));
vi.mock("cohere-ai", () => ({
    CohereClient: class {
        chat = sdk.cohere.chat;
    },
}));
vi.mock("@huggingface/inference", () => ({
    HfInference: class {
        chatCompletion = sdk.huggingface.chatCompletion;
    },
}));
vi.mock("@google/generative-ai", async (original) => ({
    ...(await original<object>()),
    GoogleGenerativeAI: class {
        getGenerativeModel() {
            return { generateContent: sdk.gemini.generateContent };
        }
    },
}));

import { CerebrasProvider } from "./cerebras";
import { CohereProvider } from "./cohere";
import { DeepSeekProvider } from "./deepseek";
import { GeminiProvider } from "./gemini";
import { GroqProvider } from "./groq";
import { HuggingFaceProvider } from "./huggingface";
import { PROVIDER_TIMEOUT_MS } from "./limits";
import { MistralProvider } from "./mistral";
import { OllamaProvider } from "./ollama";
import { OpenRouterProvider } from "./openrouter";
import type { AiProvider } from "./types";

type Call = ReturnType<typeof vi.fn>;
const fetchMock = vi.fn();

const chatReply = (content: string) => ({ choices: [{ message: { content }, finish_reason: "stop" }] });

interface Spec {
    name: string;
    make: () => AiProvider;
    /** El método del SDK (o fetch) por el que sale el pedido. */
    call: Call;
    /** Una respuesta normal de ese SDK con el texto dado. */
    reply: (text: string) => unknown;
    /** La señal de corte que recibió el SDK en su última llamada. */
    signalOf: (args: unknown[]) => AbortSignal | undefined;
}

const second = (args: unknown[]) => args[1] as Record<string, unknown> | undefined;

const SPECS: Spec[] = [
    { name: "groq", make: () => new GroqProvider("key"), call: sdk.groq.create, reply: chatReply, signalOf: (args) => second(args)?.signal as AbortSignal },
    { name: "cerebras", make: () => new CerebrasProvider("key"), call: sdk.openai.create, reply: chatReply, signalOf: (args) => second(args)?.signal as AbortSignal },
    { name: "deepseek", make: () => new DeepSeekProvider("key"), call: sdk.openai.create, reply: chatReply, signalOf: (args) => second(args)?.signal as AbortSignal },
    { name: "openrouter", make: () => new OpenRouterProvider("key"), call: sdk.openai.create, reply: chatReply, signalOf: (args) => second(args)?.signal as AbortSignal },
    {
        name: "huggingface",
        make: () => new HuggingFaceProvider("key"),
        call: sdk.huggingface.chatCompletion,
        reply: chatReply,
        signalOf: (args) => second(args)?.signal as AbortSignal,
    },
    {
        name: "mistral",
        make: () => new MistralProvider("key"),
        call: sdk.mistral.complete,
        reply: (content) => ({ choices: [{ message: { content }, finishReason: "stop" }] }),
        signalOf: (args) => second(args)?.signal as AbortSignal,
    },
    {
        name: "cohere",
        make: () => new CohereProvider("key"),
        call: sdk.cohere.chat,
        reply: (text) => ({ text, finishReason: "COMPLETE" }),
        signalOf: (args) => second(args)?.abortSignal as AbortSignal,
    },
    {
        name: "gemini",
        make: () => new GeminiProvider("key"),
        call: sdk.gemini.generateContent,
        reply: (text) => ({ response: { text: () => text, candidates: [{ finishReason: "STOP" }] } }),
        signalOf: (args) => second(args)?.signal as AbortSignal,
    },
    {
        name: "ollama",
        make: () => new OllamaProvider(),
        call: fetchMock,
        reply: (response) => ({ ok: true, status: 200, json: async () => ({ response, done_reason: "stop" }), text: async () => "" }),
        signalOf: (args) => second(args)?.signal as AbortSignal,
    },
];

beforeEach(() => {
    vi.clearAllMocks();
    sdk.groq.options.length = 0;
    sdk.openai.options.length = 0;
    sdk.mistral.options.length = 0;
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe.each(SPECS)("proveedor $name", ({ make, call, reply, signalOf }) => {
    it("devuelve el texto que generó el modelo", async () => {
        call.mockResolvedValue(reply("listo"));

        expect(await make().generate("hola")).toBe("listo");
    });

    it("le pasa al SDK la señal de corte: al abortarla el pedido deja de correr", async () => {
        call.mockResolvedValue(reply("listo"));
        const controller = new AbortController();

        await make().generate("hola", { signal: controller.signal });

        const signal = signalOf(call.mock.calls[0]);
        expect(signal).toBeInstanceOf(AbortSignal);
        expect(signal?.aborted).toBe(false);
        controller.abort();
        expect(signal?.aborted).toBe(true);
    });
});

describe("reintentos y esperas propias de los SDK", () => {
    it("groq y los compatibles con OpenAI no reintentan solos ni esperan más que el tiempo por proveedor", () => {
        new GroqProvider("key");
        new CerebrasProvider("key");
        new DeepSeekProvider("key");
        new OpenRouterProvider("key");

        expect(sdk.groq.options).toEqual([expect.objectContaining({ maxRetries: 0, timeout: PROVIDER_TIMEOUT_MS })]);
        expect(sdk.openai.options).toHaveLength(3);
        for (const options of sdk.openai.options) {
            expect(options).toEqual(expect.objectContaining({ maxRetries: 0, timeout: PROVIDER_TIMEOUT_MS }));
        }
    });

    it("mistral corta por su cuenta al vencer el tiempo por proveedor", () => {
        new MistralProvider("key");

        expect(sdk.mistral.options).toEqual([expect.objectContaining({ timeoutMs: PROVIDER_TIMEOUT_MS })]);
    });

    it("cohere no reintenta solo, ni al generar ni en el ping", async () => {
        sdk.cohere.chat.mockResolvedValue({ text: "listo", finishReason: "COMPLETE" });
        const provider = new CohereProvider("key");

        await provider.generate("hola");
        await provider.checkHealth();

        for (const [, options] of sdk.cohere.chat.mock.calls) {
            expect(options).toEqual(expect.objectContaining({ maxRetries: 0, timeoutInSeconds: PROVIDER_TIMEOUT_MS / 1000 }));
        }
    });

    it("huggingface no reintenta solo, ni al generar ni en el ping", async () => {
        sdk.huggingface.chatCompletion.mockResolvedValue(chatReply("listo"));
        const provider = new HuggingFaceProvider("key");

        await provider.generate("hola");
        await provider.checkHealth();

        for (const [, options] of sdk.huggingface.chatCompletion.mock.calls) {
            expect(options).toEqual(expect.objectContaining({ retry_on_error: false }));
        }
    });

    it("gemini corta por su cuenta al vencer el tiempo por proveedor, también en el ping", async () => {
        sdk.gemini.generateContent.mockResolvedValue({ response: { text: () => "listo", candidates: [{ finishReason: "STOP" }] } });
        const provider = new GeminiProvider("key");

        await provider.generate("hola");
        await provider.checkHealth();

        for (const [, options] of sdk.gemini.generateContent.mock.calls) {
            expect(options).toEqual(expect.objectContaining({ timeout: PROVIDER_TIMEOUT_MS }));
        }
    });
});
