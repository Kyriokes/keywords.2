import { getAiProvider } from "./providers/factory";
import type { AiProvider } from "./providers/types";
import type { McpOptions } from "./types";
import { providerManager } from "./providerManager";
import { ProviderTimeoutError, classifyProviderError, retryAfterMsOf } from "./helpers/classifyProviderError";

/** Lo que se espera a un proveedor antes de pasar al siguiente. Los SDK esperan minutos y reintentan solos. */
export const PROVIDER_TIMEOUT_MS = 30_000;

/** No cancela el pedido al proveedor, pero deja de esperarlo. */
function generateWithTimeout(provider: AiProvider, prompt: string): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ProviderTimeoutError(provider.id, PROVIDER_TIMEOUT_MS)), PROVIDER_TIMEOUT_MS);
    });
    return Promise.race([provider.generate(prompt), timeout]).finally(() => clearTimeout(timer));
}

export async function postToMcp(
    prompt: string,
    opts?: McpOptions
): Promise<{ text: string; providerId: string }> {
    const maxRetries = 5;
    let attempts = 0;
    const currentExcludes = [...(opts?.excludeProviders || [])];

    while (attempts < maxRetries) {
        // 1. Get Provider
        const provider = getAiProvider([...currentExcludes]);
        const pid = provider.id;

        try {
            console.log(`[Client] Attempt ${attempts + 1}: Using provider ${pid}`);

            // 2. Generate
            const text = await generateWithTimeout(provider, prompt);

            // 3. Success (Technical)
            // Note: Business logic rejection happens later via API
            providerManager.logGeneration(pid);

            return { text, providerId: pid };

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
            else if (kind === "timeout") providerManager.reportTimeout(pid, message);
            currentExcludes.push(pid);

            // getAiProvider returns Ollama as the *last* resort: if it failed there is nothing left to try.
            if (pid === 'ollama') {
                console.error("[Client] Fallback provider (Ollama) failed. Aborting.");
                throw error;
            }
        }

        attempts++;
    }

    throw new Error("All AI providers failed.");
}
