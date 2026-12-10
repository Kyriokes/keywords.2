import { AiProvider, GenerateOptions, GenerateResult, HealthCheckResult } from "./types";
import { describeProviderError } from "../helpers/classifyProviderError";
import { PROVIDER_TIMEOUT_MS } from "./limits";
import { GoogleGenerativeAI } from "@google/generative-ai";

export class GeminiProvider implements AiProvider {
    id = "gemini";
    name = "Google Gemini";
    
    private client: GoogleGenerativeAI;
    private model: string;

    constructor(apiKey: string, model: string = "gemini-2.5-flash") {
        this.client = new GoogleGenerativeAI(apiKey);
        this.model = model;
    }

    async generate(prompt: string, opts: GenerateOptions = {}): Promise<GenerateResult> {
        try {
            const model = this.client.getGenerativeModel({ model: this.model });
            const result = await model.generateContent(prompt, { signal: opts.signal, timeout: PROVIDER_TIMEOUT_MS });
            const response = await result.response;
            return { text: response.text(), truncated: response.candidates?.[0]?.finishReason === "MAX_TOKENS" };
        } catch (error) {
            console.error("Gemini Provider Error:", error);
            throw error;
        }
    }

    async checkHealth(): Promise<HealthCheckResult> {
        try {
            const model = this.client.getGenerativeModel({ model: this.model });
            await model.generateContent("ping", { timeout: PROVIDER_TIMEOUT_MS });
            return { ok: true };
        } catch (e: unknown) {
            console.error("Gemini Health Check Failed:", e);
            if (e instanceof Error) {
                if (e.message.includes("404") || e.message.includes("not found")) {
                    return { ok: false, error: "Modelo no encontrado o API no habilitada (404)" };
                }
            }
            // El mensaje del SDK queda en el log; al panel va solo qué tipo de error fue
            return { ok: false, error: describeProviderError(e) };
        }
    }
}