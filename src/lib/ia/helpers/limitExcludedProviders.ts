import { isProviderId, type ProviderId } from "../providers/ids";

/** Cuántos proveedores puede pedir excluir un pedido como máximo. */
export const MAX_EXCLUDED_PROVIDERS = 3;
// Proveedores que tienen que quedar para elegir cuando hay suficientes configurados
const MIN_REMAINING_PROVIDERS = 2;

/**
 * Acota la lista de proveedores a excluir que manda el cliente ("Probar otra IA" excluye al que se rechazó).
 * Sin tope, el cliente podría excluir a todos menos uno y elegir a voluntad qué proveedor atiende su pedido.
 * Se queda con los últimos pedidos (los rechazos más recientes) y siempre deja al menos dos configurados
 * para elegir; con dos configurados permite excluir uno, que es lo mínimo para que el reintento sirva.
 * `configured` son los proveedores con API key (sin Ollama).
 */
export function limitExcludedProviders(requested: unknown, configured: readonly string[]): ProviderId[] {
    if (!Array.isArray(requested)) return [];

    const unique = Array.from(new Set(requested.filter(isProviderId)));
    const max = Math.min(MAX_EXCLUDED_PROVIDERS, Math.max(1, configured.length - MIN_REMAINING_PROVIDERS));
    const excluded = unique.filter((id) => configured.includes(id)).slice(-max);

    // Ollama es el último recurso local: excluirlo no cambia cuál de los otros se elige
    if (unique.includes("ollama")) excluded.push("ollama");
    return excluded;
}
