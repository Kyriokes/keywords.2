import "server-only";

import prisma from "@/lib/prisma";
import { CHECK_TIMEOUT_MS, closeDeadPostings, type SearchedProfile } from "./closeDead";
import { runScheduledSearch, type FetchCache } from "./run";
import { SEARCH_SETTINGS_SELECT } from "./settings";
import { mapLimit, type AtsSource } from "./sources";
import { withMoreClosed } from "./summary";

// La búsqueda automática de todos los perfiles que la activaron, dentro de una corrida del cron.

/** Margen antes del límite de la función (maxDuration de la ruta): los que no entran van primero en la próxima corrida. */
export const TIME_BUDGET_MS = 240_000;
/** Hasta cuándo se revisan las ofertas que ya no están publicadas: lo que falta hasta maxDuration es para terminar. */
export const REVIEW_UNTIL_MS = 270_000;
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
    /** Ofertas que se cerraron después de las búsquedas porque ya no están publicadas, entre todos. */
    closed: number;
}

/** Una búsqueda que terminó bien, con el resumen que quedó guardado y las cerradas que ya cuenta. */
interface Searched extends SearchedProfile {
    summary: string;
    closed: number;
}

/**
 * Busca para todos los perfiles a los que les toca, primero a los que hace más que no se buscan y de a
 * PROFILE_CONCURRENCY a la vez, hasta que se acaba el tiempo de la corrida. Deja en el log cuántos se procesaron
 * del total: si quedaron perfiles afuera o alguno no terminó, como advertencia. Cuando terminaron todas las búsquedas
 * revisa, en el tiempo que queda, las ofertas que ya no están publicadas (closeDeadAfterSearches).
 */
export async function runDueSearches(
    opts: { budgetMs?: number; profileTimeoutMs?: number; minProfileMs?: number; concurrency?: number; reviewUntilMs?: number } = {}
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
    const result: DueSearchesResult = { total: pending.length, processed: 0, created: 0, failed: 0, timedOut: 0, skipped: 0, left: 0, closed: 0 };
    const searched: Searched[] = [];
    const throttled = new Set<AtsSource>();

    await mapLimit(pending, opts.concurrency ?? PROFILE_CONCURRENCY, async (settings) => {
        const remaining = budgetMs - (Date.now() - started);
        // Los que no llegan a empezar no se reservan: quedan primeros para la próxima corrida
        if (remaining < minProfileMs) {
            result.left++;
            return;
        }
        // Cada perfil reserva su corrida antes de buscar y tiene su propio tope (ver runScheduledSearch)
        const outcome = await runScheduledSearch(settings, cache, Math.min(profileTimeoutMs, remaining), throttled).catch((error) => {
            // No debería tirar nunca; si pasa, que no se lleve puestos a los demás perfiles
            console.error(`Job search crashed for ${settings.profileId}:`, error);
            return { status: "FAILED" as const };
        });
        if (outcome.status === "SKIPPED") {
            result.skipped++;
            return;
        }
        result.processed++;
        if (outcome.status === "DONE") {
            const { created, closed, summary, reviewedBoards } = outcome;
            result.created += created;
            searched.push({ profileId: settings.profileId, closed, summary, reviewedBoards });
        } else result.failed++;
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

    result.closed = await closeDeadAfterSearches(searched, throttled, (opts.reviewUntilMs ?? REVIEW_UNTIL_MS) - (Date.now() - started));
    return result;
}

/**
 * La segunda pasada del cron: con las búsquedas ya guardadas, cierra las ofertas que ya no están publicadas en los `left`
 * ms que quedan y suma las que cerró al resumen de su perfil. Va aparte de las búsquedas porque el cuidado con cada portal
 * (no insistir después de un 429, repartir los pedidos) es entre todos los perfiles. Nunca tira. Devuelve cuántas cerró.
 */
async function closeDeadAfterSearches(searched: Searched[], throttled: Set<AtsSource>, left: number): Promise<number> {
    if (searched.length === 0) return 0;
    if (left < CHECK_TIMEOUT_MS) {
        console.warn("No quedó tiempo para revisar las ofertas que ya no están publicadas.");
        return 0;
    }
    let total = 0;
    try {
        const closedNow = await closeDeadPostings(searched, { signal: AbortSignal.timeout(left), throttled });
        for (const { profileId, summary, closed } of searched) {
            const more = closedNow.get(profileId) ?? 0;
            if (more === 0) continue;
            total += more;
            // Solo si sigue siendo el de esta búsqueda: el usuario pudo buscar de nuevo mientras tanto
            await prisma.jobSearchSettings
                .updateMany({ where: { profileId, lastResult: summary }, data: { lastResult: withMoreClosed(summary, closed, more) } })
                .catch((error) => console.error(`Closed postings not added to the summary of ${profileId}:`, error));
        }
        console.log(`Ofertas que ya no están publicadas: se cerraron ${total} entre ${searched.length} perfiles.`);
    } catch (error) {
        console.error("Dead postings not closed:", error);
    }
    return total;
}
