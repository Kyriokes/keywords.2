import "server-only";

import { isRateLimitedShared } from "@/lib/rateLimit";
import type { ActionResult } from "@/lib/validation";
import { createListingStore } from "./listingStore";
import { runJobSearch, type SearchDecision, type SearchSettingsInput } from "./run";
import { ATS_SOURCES } from "./sources";

// "Probar filtros": la misma búsqueda, sin guardar nada. La configuración llega del navegador sin estar guardada,
// así que cada prueba podía repetir todos los pedidos a los portales y a 30 empresas distintas, con la dirección y
// el nombre de KeyWords: unas pocas cuentas alcanzaban para que un portal empezara a rechazar a todos.

/** Lo que respondió una fuente se reutiliza este tiempo: para afinar filtros no hace falta lo publicado en el último minuto. */
export const PREVIEW_CACHE_TTL_MS = 30 * 60 * 1000;
/** Tope de una prueba; la página que la llama admite 120 s. Pasado ese tiempo se cortan también los pedidos en vuelo. */
export const PREVIEW_TIMEOUT_MS = 90_000;
/** Ventana del tope global por fuente. */
export const PREVIEW_SOURCE_WINDOW_MS = 30 * 60 * 1000;
/** Consultas que salen a cada portal por ventana, entre las pruebas de todos los usuarios (lo que está en caché no cuenta). */
export const PREVIEW_AGGREGATOR_LOADS = 6;
/** Empresas que se consultan en cada ATS por ventana, entre todos: dos pruebas completas de 30 empresas. */
export const PREVIEW_ATS_LOADS = 60;

// En la memoria del proceso: lo comparten las pruebas que atiende la misma instancia. El tope global por fuente sí
// se cuenta en la base, así que vale entre todas.
const listings = createListingStore({ ttlMs: PREVIEW_CACHE_TTL_MS, maxEntries: 300, maxChars: 30_000_000 });

/** Deja pasar una consulta más a la fuente si no se llegó a su tope global; si no, tira con un mensaje para el usuario. */
async function admit(source: string): Promise<void> {
    const max = (ATS_SOURCES as readonly string[]).includes(source) ? PREVIEW_ATS_LOADS : PREVIEW_AGGREGATOR_LOADS;
    if (await isRateLimitedShared(`job-search-preview-source:${source}`, max, PREVIEW_SOURCE_WINDOW_MS)) {
        throw new Error("se probó demasiadas veces en poco tiempo; esperá un rato");
    }
}

/**
 * Prueba la configuración de búsqueda sin cargar nada en la cola. Lo que una fuente respondió hace poco sale del
 * caché; lo que hay que pedir pasa por el tope global de la fuente; y si la prueba tarda demasiado se corta, con
 * los pedidos que tenga en vuelo.
 */
export async function previewSearch(
    profileId: string,
    settings: SearchSettingsInput
): Promise<ActionResult<{ summary: string; decisions: SearchDecision[]; errors: string[] }>> {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(new Error("La prueba de filtros tardó demasiado")), PREVIEW_TIMEOUT_MS);
    try {
        // El caché de pedidos (el Map) es solo de esta prueba: por eso el corte puede llegar hasta los pedidos
        const result = await runJobSearch(profileId, settings, new Map(), { dryRun: true, signal, abortRequests: true, listings, admit });
        return { ok: true, data: { summary: result.summary, decisions: result.decisions, errors: result.errors } };
    } catch (error) {
        if (!signal.aborted) throw error;
        return {
            ok: false,
            code: "TIMEOUT",
            message: "La prueba tardó demasiado y se cortó. Lo que ya respondieron los portales quedó guardado: volvé a probar en un momento.",
        };
    } finally {
        clearTimeout(timer);
    }
}
