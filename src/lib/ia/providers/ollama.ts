import { AiProvider, GenerateOptions, GenerateResult, HealthCheckResult } from "./types";
import { describeProviderError } from "../helpers/classifyProviderError";
import { MAX_OUTPUT_TOKENS, PROVIDER_TIMEOUT_MS } from "./limits";

export class OllamaProvider implements AiProvider {
    id = "ollama";
    name = "Ollama (Local)";
    
    private url: string;
    private model: string;

    constructor(url: string = "http://127.0.0.1:11434/api/generate", model: string = "llama3.1") {
        this.url = url;
        this.model = model;
    }

    async generate(prompt: string, opts: GenerateOptions = {}): Promise<GenerateResult> {
        const body = {
            model: this.model,
            prompt,
            temperature: 0,
            max_tokens: MAX_OUTPUT_TOKENS,
            stream: false
        };

        const controller = new AbortController();
        const id = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
        // Se corta por tiempo propio (el ping no trae señal) o cuando lo pide quien llama
        const signal = opts.signal ? AbortSignal.any([controller.signal, opts.signal]) : controller.signal;

        try {
            const res = await fetch(this.url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
                signal,
            });

            if (!res.ok) {
                const text = await res.text().catch(() => "");
                // El status viaja en el error para poder distinguir un pedido rechazado de una caída
                throw Object.assign(new Error(`Ollama Error ${res.status}: ${text}`), { status: res.status });
            }

            const json = await res.json();
            return { text: json.response || "", truncated: json.done_reason === "length" };
        } finally {
            clearTimeout(id);
        }
    }

    async checkHealth(): Promise<HealthCheckResult> {
        try {
            await this.generate("ping");
            return { ok: true };
        } catch (e: unknown) {
            console.error("Ollama Health Check Failed:", e);
            if (e instanceof Error) {
                if (e.message.includes("fetch failed") || e.message.includes("ECONNREFUSED")) {
                    return { ok: false, error: "Servicio local no disponible (Revisa si Ollama está corriendo)" };
                }
            }
            // El mensaje del SDK queda en el log; al panel va solo qué tipo de error fue
            return { ok: false, error: describeProviderError(e) };
        }
    }
}