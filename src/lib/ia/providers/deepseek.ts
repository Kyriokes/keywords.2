import { AiProvider, GenerateOptions, GenerateResult, HealthCheckResult } from "./types";
import { describeProviderError } from "../helpers/classifyProviderError";
import { MAX_OUTPUT_TOKENS, PROVIDER_TIMEOUT_MS } from "./limits";
import OpenAI from "openai";

export class DeepSeekProvider implements AiProvider {
    id = "deepseek";
    name = "DeepSeek V3";
    
    private client: OpenAI;
    private model: string;

    constructor(apiKey: string, model: string = "deepseek-chat") {
        this.client = new OpenAI({
            baseURL: 'https://api.deepseek.com',
            apiKey: apiKey,
            maxRetries: 0,
            timeout: PROVIDER_TIMEOUT_MS,
        });
        this.model = model;
    }

    async generate(prompt: string, opts: GenerateOptions = {}): Promise<GenerateResult> {
        try {
            const completion = await this.client.chat.completions.create({
                messages: [
                    { role: "user", content: prompt }
                ],
                model: this.model,
                temperature: 0,
                max_tokens: MAX_OUTPUT_TOKENS,
                stream: false
            }, { signal: opts.signal });

            const choice = completion.choices[0];
            return { text: choice?.message?.content || "", truncated: choice?.finish_reason === "length" };
        } catch (error) {
            console.error("DeepSeek Provider Error:", error);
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
            console.error("DeepSeek Health Check Failed:", e);
            if (e instanceof Error) {
                if (e.message.includes("402") || e.message.includes("Insufficient Balance")) {
                    return { ok: false, error: "Saldo insuficiente (Billing)" };
                }
            }
            // El mensaje del SDK queda en el log; al panel va solo qué tipo de error fue
            return { ok: false, error: describeProviderError(e) };
        }
    }
}