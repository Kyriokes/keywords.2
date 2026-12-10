import { getAiProvider } from "./providers/factory";
import type { AiProvider, GenerateResult } from "./providers/types";
import type { McpOptions } from "./types";
import { providerManager } from "./providerManager";
import { ProviderTimeoutError, ProviderTruncatedError, classifyProviderError, retryAfterMsOf } from "./helpers/classifyProviderError";
import { PROVIDER_TIMEOUT_MS } from "./providers/limits";

export { PROVIDER_TIMEOUT_MS };

/**
 * Tiempo total de un pedido con todos sus intentos. Queda por debajo del máximo de las funciones que lo
 * llaman (60 s el análisis de una oferta; 120 s la cola y el agente, que piden hasta dos textos por carta):
 * si la plataforma corta la función antes, el usuario se queda sin respuesta y sin que se le devuelva el intento.
 */
export const TOTAL_TIMEOUT_MS = 50_000;
// Con menos tiempo que este ya no se empieza otro intento
const MIN_ATTEMPT_MS = 5_000;

/**
 * Espera al proveedor hasta `ms`. Al vencer deja de esperarlo y además le corta el pedido:
 * si siguiera generando se pagaría una respuesta que ya nadie va a leer.
 */
function generateWithTimeout(provider: AiProvider, prompt: string, ms: number): Promise<GenerateResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            reject(new ProviderTimeoutError(provider.id, ms));
            controller.abort();
        }, ms);
    });
    return Promise.race([provider.generate(prompt, { signal: controller.signal }), timeout]).finally(() => clearTimeout(timer));
}

export async function postToMcp(
    prompt: string,
    opts?: McpOptions
): Promise<{ text: string; providerId: string }> {
    const maxRetries = 5;
    let attempts = 0;
    const currentExcludes = [...(opts?.excludeProviders || [])];
    const deadline = Date.now() + TOTAL_TIMEOUT_MS;
    let truncated: ProviderTruncatedError | null = null;

    while (attempts < maxRetries) {
        const remaining = deadline - Date.now();
        if (remaining < MIN_ATTEMPT_MS) break;
        const waitMs = Math.min(PROVIDER_TIMEOUT_MS, remaining);

        // 1. Get Provider
        const provider = getAiProvider([...currentExcludes]);
        const pid = provider.id;

        let failure: unknown;
        try {
            console.log(`[Client] Attempt ${attempts + 1}: Using provider ${pid}`);

            // 2. Generate
            const result = await generateWithTimeout(provider, prompt, waitMs);

            if (!result.truncated || !opts?.rejectTruncated) {
                // 3. Success (Technical)
                // Note: Business logic rejection happens later via API
                providerManager.logGeneration(pid);

                return { text: result.text, providerId: pid };
            }

            // Respondió, pero el texto quedó cortado y acá hace falta entero. No es una falla del proveedor
            // (la respuesta no entró en el máximo de salida): no se lo pausa; se prueba con el siguiente.
            console.error(`[Client] Provider ${pid} returned a truncated response`);
            failure = truncated = new ProviderTruncatedError(pid);
        } catch (error) {
            console.error(`[Client] Provider ${pid} failed:`, error);

            // 4. Failure
            // El prompt lo arma en parte el usuario: solo se pausa al proveedor (para todos) si el error es suyo.
            // Un pedido que el proveedor rechazó por contenido o tamaño no lo penaliza; se prueba con el siguiente.
            const message = error instanceof Error ? error.message : String(error);
            const kind = classifyProviderError(error);
            if (kind === "outage") providerManager.reportFailure(pid, message);
            // Un 429 es el límite de esa key: pausa corta y sin penalizarlo, y el pedido sigue con otro proveedor
            else if (kind === "rate_limit") providerManager.reportRateLimit(pid, message, retryAfterMsOf(error));
            // Si el intento tuvo menos tiempo porque se acababa el total, no dice nada del proveedor
            else if (kind === "timeout" && waitMs === PROVIDER_TIMEOUT_MS) providerManager.reportTimeout(pid, message);
            failure = error;
        }

        currentExcludes.push(pid);

        // getAiProvider returns Ollama as the *last* resort: if it failed there is nothing left to try.
        if (pid === 'ollama') {
            console.error("[Client] Fallback provider (Ollama) failed. Aborting.");
            throw truncated ?? failure;
        }

        attempts++;
    }

    // Si alguno llegó a responder y quedó cortado, eso es lo que hay que contarle a quien llamó
    throw truncated ?? new Error("All AI providers failed.");
}
