import "server-only";

import prisma from "@/lib/prisma";
import { runScheduledSearch, type FetchCache } from "./run";
import { SEARCH_SETTINGS_SELECT } from "./settings";
import { mapLimit } from "./sources";

// La búsqueda automática de todos los perfiles que la activaron, dentro de una corrida del cron.

/** Margen antes del límite de la función (maxDuration de la ruta): los que no entran van primero en la próxima corrida. */
export const TIME_BUDGET_MS = 240_000;
/** Tope de un perfil: uno solo no se puede llevar todo el tiempo de los demás. */
export const PROFILE_TIMEOUT_MS = 90_000;
/** Con menos que esto no se empieza otro perfil: se lo cortaría por la mitad. */
export const MIN_PROFILE_MS = 30_000;
/**
 * Perfiles que se buscan a la vez. De a uno, un perfil lento frenaba a toda la fila y en 240 s entraban pocos; casi
 * todo el tiempo de un perfil es esperar a los portales y a la base. Pocos, porque cada uno consulta además hasta
 * 5 empresas a la vez y todos comparten las conexiones a la base.
 */
export const PROFILE_CONCURRENCY = 4;
/**
 * Un perfil buscado hace menos que esto no se vuelve a buscar. Así una corrida repetida (Vercel puede entregar
 * dos veces el mismo cron) no le busca de nuevo a todos, y si se suman corridas en vercel.json con una hora o dos
 * de diferencia, las que siguen a la primera toman solo a los que quedaron afuera. Tiene que ser más que lo que
 * separa a la primera corrida del día de la última y bastante menos que un día.
 */
export const RERUN_AFTER_MS = 6 * 60 * 60 * 1000;

export interface DueSearchesResult {
    /** Perfiles a los que les tocaba buscar al empezar la corrida. */
    total: number;
    /** Los que se buscaron, hayan terminado bien o no. */
    processed: number;
    /** Ofertas nuevas en la cola, entre todos. */
    created: number;
    /** Los que no terminaron bien (incluye los cortados por tiempo). */
    failed: number;
    /** De los que no terminaron bien, los que se cortaron por tiempo. */
    timedOut: number;
    /** Los que otra corrida o un "Buscar ahora" tomó primero. */
    skipped: number;
    /** Los que no llegaron a empezar porque se acabó el tiempo: quedan primeros para la próxima corrida. */
    left: number;
}

/**
 * Busca para todos los perfiles a los que les toca, primero a los que hace más que no se buscan y de a
 * PROFILE_CONCURRENCY a la vez, hasta que se acaba el tiempo de la corrida. Deja en el log cuántos se procesaron
 * del total: si quedaron perfiles afuera o alguno no terminó, como advertencia.
 */
export async function runDueSearches(
    opts: { budgetMs?: number; profileTimeoutMs?: number; minProfileMs?: number; concurrency?: number } = {}
): Promise<DueSearchesResult> {
    const budgetMs = opts.budgetMs ?? TIME_BUDGET_MS;
    const profileTimeoutMs = opts.profileTimeoutMs ?? PROFILE_TIMEOUT_MS;
    const minProfileMs = opts.minProfileMs ?? MIN_PROFILE_MS;
    const started = Date.now();

    const pending = await prisma.jobSearchSettings.findMany({
        where: { enabled: true, OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(started - RERUN_AFTER_MS) } }] },
        // Los que hace más tiempo que no se buscan, primero
        orderBy: { lastRunAt: { sort: "asc", nulls: "first" } },
        select: { ...SEARCH_SETTINGS_SELECT, lastRunAt: true },
    });

    // Los pedidos a los portales se comparten: los perfiles que corren a la vez esperan el mismo pedido
    const cache: FetchCache = new Map();
    const result: DueSearchesResult = { total: pending.length, processed: 0, created: 0, failed: 0, timedOut: 0, skipped: 0, left: 0 };

    await mapLimit(pending, opts.concurrency ?? PROFILE_CONCURRENCY, async (settings) => {
        const remaining = budgetMs - (Date.now() - started);
        // Los que no llegan a empezar no se reservan: quedan primeros para la próxima corrida
        if (remaining < minProfileMs) {
            result.left++;
            return;
        }
        // Cada perfil reserva su corrida antes de buscar y tiene su propio tope (ver runScheduledSearch)
        const outcome = await runScheduledSearch(settings, cache, Math.min(profileTimeoutMs, remaining)).catch((error) => {
            // No debería tirar nunca; si pasa, que no se lleve puestos a los demás perfiles
            console.error(`Job search crashed for ${settings.profileId}:`, error);
            return { status: "FAILED" as const };
        });
        if (outcome.status === "SKIPPED") {
            result.skipped++;
            return;
        }
        result.processed++;
        if (outcome.status === "DONE") result.created += outcome.created;
        else result.failed++;
        if (outcome.status === "TIMEOUT") result.timedOut++;
    });

    const summary =
        `Búsqueda automática: se buscó para ${result.processed} de ${result.total} perfiles ` +
        `(${result.created} ofertas nuevas, ${result.failed - result.timedOut} fallaron, ${result.timedOut} se cortaron por tiempo` +
        `${result.skipped ? `, ${result.skipped} ya los había tomado otra corrida` : ""}).` +
        (result.left ? ` ${result.left} no llegaron a empezar y quedan para la próxima corrida.` : "");
    // Con perfiles afuera o sin terminar es una advertencia: es la señal de que la corrida no alcanza
    if (result.left || result.failed) console.warn(summary);
    else console.log(summary);

    return result;
}
