import { CohereClient } from "cohere-ai";
import { AiProvider, GenerateOptions, GenerateResult, HealthCheckResult } from "./types";
import { describeProviderError } from "../helpers/classifyProviderError";
import { PROVIDER_TIMEOUT_MS } from "./limits";

// El SDK reintenta dos veces por su cuenta y espera hasta cinco minutos: acá no
const REQUEST_OPTIONS = { maxRetries: 0, timeoutInSeconds: PROVIDER_TIMEOUT_MS / 1000 };

export class CohereProvider implements AiProvider {
    id = "cohere";
    name = "Cohere (Command R)";
    
    private client: CohereClient;
    private model: string;

    constructor(apiKey: string, model: string = "command-r7b-12-2024") {
        this.client = new CohereClient({
            token: apiKey,
        });
        this.model = model;
    }

    async generate(prompt: string, opts: GenerateOptions = {}): Promise<GenerateResult> {
        try {
            const chatResponse = await this.client.chat({
                model: this.model,
                message: prompt,
                temperature: 0,
            }, { ...REQUEST_OPTIONS, abortSignal: opts.signal });

            return { text: chatResponse.text, truncated: chatResponse.finishReason === "MAX_TOKENS" };
        } catch (error) {
            console.error("Cohere Provider Error:", error);
            throw error;
        }
    }

    async checkHealth(): Promise<HealthCheckResult> {
        try {
            await this.client.chat({
                model: this.model,
                message: "ping",
                maxTokens: 1,
            }, REQUEST_OPTIONS);
            return { ok: true };
        } catch (e: unknown) {
            console.error("Cohere Health Check Failed:", e);
            // El mensaje del SDK queda en el log; al panel va solo qué tipo de error fue
            return { ok: false, error: describeProviderError(e) };
        }
    }
}