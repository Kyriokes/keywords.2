import { Mistral } from '@mistralai/mistralai';
import { AiProvider, GenerateOptions, GenerateResult, HealthCheckResult } from "./types";
import { describeProviderError } from "../helpers/classifyProviderError";
import { MAX_OUTPUT_TOKENS, PROVIDER_TIMEOUT_MS } from "./limits";

export class MistralProvider implements AiProvider {
    id = "mistral";
    name = "Mistral AI";
    
    private client: Mistral;
    private model: string;

    constructor(apiKey: string, model: string = "ministral-14b-latest") {
        this.client = new Mistral({
            apiKey: apiKey,
            timeoutMs: PROVIDER_TIMEOUT_MS,
        });
        this.model = model;
    }

    async generate(prompt: string, opts: GenerateOptions = {}): Promise<GenerateResult> {
        try {
            const chatResponse = await this.client.chat.complete({
                model: this.model,
                messages: [
                    { role: "user", content: prompt }
                ],
                temperature: 0,
                maxTokens: MAX_OUTPUT_TOKENS,
            }, { signal: opts.signal });

            // Acceso al contenido de la respuesta
            const choice = chatResponse.choices?.[0];
            const content = choice?.message?.content;
            // "model_length" es el mismo corte, cuando el tope lo pone el modelo y no el pedido
            const truncated = choice?.finishReason === "length" || choice?.finishReason === "model_length";

            // Mistral puede devolver contenido como string o array de fragmentos
            return { text: typeof content === 'string' ? content : "", truncated };
        } catch (error) {
            console.error("Mistral Provider Error:", error);
            throw error;
        }
    }

    async checkHealth(): Promise<HealthCheckResult> {
        try {
            // Un "ping" rápido para verificar la API Key y conexión
            await this.client.chat.complete({
                model: this.model,
                messages: [{ role: "user", content: "ping" }],
                maxTokens: 1,
            });
            return { ok: true };
        } catch (e: unknown) {
            console.error("Mistral Health Check Failed:", e);
            // El mensaje del SDK queda en el log; al panel va solo qué tipo de error fue
            return { ok: false, error: describeProviderError(e) };
        }
    }
}