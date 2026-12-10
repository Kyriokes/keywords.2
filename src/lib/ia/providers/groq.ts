import { AiProvider, GenerateOptions, GenerateResult, HealthCheckResult } from "./types";
import { describeProviderError } from "../helpers/classifyProviderError";
import { MAX_OUTPUT_TOKENS, PROVIDER_TIMEOUT_MS } from "./limits";
import Groq from "groq-sdk";

export class GroqProvider implements AiProvider {
    id = "groq";
    name = "Groq (Qwen 3.8)";
    
    private client: Groq;
    private model: string;

    constructor(apiKey: string, model: string = "qwen/qwen3.8-27b") {
        this.client = new Groq({
            apiKey: apiKey,
            maxRetries: 0,
            timeout: PROVIDER_TIMEOUT_MS,
        });
        this.model = model;
    }

    async generate(prompt: string, opts: GenerateOptions = {}): Promise<GenerateResult> {
        try {
            const chatCompletion = await this.client.chat.completions.create({
                messages: [
                    { role: "user", content: prompt }
                ],
                model: this.model,
                temperature: 0,
                max_tokens: MAX_OUTPUT_TOKENS,
                stream: false
            }, { signal: opts.signal });

            const choice = chatCompletion.choices[0];
            return { text: choice?.message?.content || "", truncated: choice?.finish_reason === "length" };
        } catch (error) {
            console.error("Groq Provider Error:", error);
            throw error;
        }
    }

    async checkHealth(): Promise<HealthCheckResult> {
        try {
            await this.client.chat.completions.create({
                messages: [{ role: "user", content: "ping" }],
                model: this.model,
                max_tokens: 1,
            });
            return { ok: true };
        } catch (e: unknown) {
            console.error("Groq Health Check Failed:", e);
            // El mensaje del SDK queda en el log; al panel va solo qué tipo de error fue
            return { ok: false, error: describeProviderError(e) };
        }
    }
}