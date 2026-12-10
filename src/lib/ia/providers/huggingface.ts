import { AiProvider, GenerateOptions, GenerateResult, HealthCheckResult } from "./types";
import { describeProviderError } from "../helpers/classifyProviderError";
import { MAX_OUTPUT_TOKENS, PROVIDER_TIMEOUT_MS } from "./limits";
import { HfInference } from "@huggingface/inference";

export class HuggingFaceProvider implements AiProvider {
    id = "huggingface";
    name = "HuggingFace (Qwen)";
    
    private client: HfInference;
    private model: string;

    constructor(apiKey: string, model: string = "Qwen/Qwen3-Next-80B-A3B-Instruct") {
        this.client = new HfInference(apiKey);
        this.model = model;
    }

    async generate(prompt: string, opts: GenerateOptions = {}): Promise<GenerateResult> {
        try {
            const completion = await this.client.chatCompletion({
                model: this.model,
                messages: [
                    { role: "user", content: prompt }
                ],
                max_tokens: MAX_OUTPUT_TOKENS,
                temperature: 0.1,
                top_p: 0.95,
            }, { signal: opts.signal, retry_on_error: false });

            const choice = completion.choices[0];
            return { text: choice?.message?.content || "", truncated: choice?.finish_reason === "length" };
        } catch (error) {
            console.error("HuggingFace Provider Error:", error);
            throw error;
        }
    }

    async checkHealth(): Promise<HealthCheckResult> {
        // Este SDK no tiene una espera máxima propia: sin esto un ping podría quedar colgado
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
        try {
            await this.client.chatCompletion({
                model: this.model,
                messages: [{ role: "user", content: "ping" }],
                max_tokens: 1,
            }, { retry_on_error: false, signal: controller.signal });
            return { ok: true };
        } catch (e: unknown) {
            console.error("HuggingFace Health Check Failed:", e);
            if (e instanceof Error) {
                if (e.message.includes("depleted your monthly included credits") || e.message.includes("Purchase pre-paid credits")) {
                    return { ok: false, error: "Créditos agotados (Hugging Face Billing)" };
                }
            }
            // El mensaje del SDK queda en el log; al panel va solo qué tipo de error fue
            return { ok: false, error: describeProviderError(e) };
        } finally {
            clearTimeout(timer);
        }
    }
}