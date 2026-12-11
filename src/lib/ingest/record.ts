import "server-only";

import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { SearchRunResult } from "./run";
import { isRememberedOffer, type IngestedOfferInput, type RunTrigger } from "./stats";

/** Las ofertas que no se vuelven a ver en este tiempo se borran: alcanza para comparar 90 días. */
export const OFFER_RETENTION_DAYS = 90;
/** Las corridas se guardan el mismo tiempo que las ofertas: las estadísticas no miran más atrás. */
export const RUN_RETENTION_DAYS = OFFER_RETENTION_DAYS;
/** Y nunca más que estas por perfil: buscando a mano cada hora se juntan miles en esos 90 días. */
export const MAX_RUNS_PER_PROFILE = 500;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Crea las ofertas que no existen (un createMany con skipDuplicates) y actualiza las conocidas. Primero un updateMany
 * para las IN_ACCOUNT, que solo renuevan lastSeenAt y timesSeen; después un updateMany por cada grupo
 * (decision, reason, score), en el orden en que aparece cada grupo. firstSeenAt y roleName no se tocan. Sin ofertas no consulta nada.
 *
 * Estas filas son además la memoria de lo que ya pasó por la cuenta (REMEMBERED_DECISIONS): la búsqueda las consulta
 * para no volver a traer una oferta cuya postulación se borró.
 */
export async function upsertIngestedOffers(
    profileId: string,
    offers: IngestedOfferInput[],
    now: Date = new Date()
): Promise<{ created: number; updated: number }> {
    if (offers.length === 0) return { created: 0, updated: 0 };

    const existing = await prisma.ingestedOffer.findMany({
        where: { profileId, externalId: { in: offers.map((offer) => offer.externalId) } },
        select: { externalId: true, decision: true, reason: true },
    });
    const known = new Set(existing.map((offer) => offer.externalId));
    const remembered = new Set(existing.filter(isRememberedOffer).map((offer) => offer.externalId));

    const fresh = offers.filter((offer) => !known.has(offer.externalId));
    let created = 0;
    if (fresh.length) {
        const result = await prisma.ingestedOffer.createMany({
            data: fresh.map((offer) => ({ ...offer, profileId, firstSeenAt: now, lastSeenAt: now })),
            skipDuplicates: true,
        });
        created = result.count;
    }

    const seenAgain = { lastSeenAt: now, timesSeen: { increment: 1 } };
    const repeated = offers.filter((offer) => known.has(offer.externalId));

    // Las que ya estaban en la cuenta no se vuelven a evaluar: conservan la decisión que tuvieron. Una repetida de otra
    // (IN_ACCOUNT con motivo) no es memoria: si no había memoria se guarda con su motivo, como el resto; si la había
    // (la postulación se borró), la memoria no se pisa.
    const keepsDecision = (offer: IngestedOfferInput) =>
        offer.decision === "IN_ACCOUNT" && (offer.reason === null || remembered.has(offer.externalId));
    const inAccount = repeated.filter(keepsDecision).map((offer) => offer.externalId);
    if (inAccount.length) {
        await prisma.ingestedOffer.updateMany({ where: { profileId, externalId: { in: inAccount } }, data: seenAgain });
    }
    // La excepción: una que la búsqueda había descartado, dejado para después o tomado como repetida y ahora está en
    // la cuenta (cargada a mano o por el agente). Si quedara con la decisión vieja, al borrarse la postulación nada
    // diría que ya pasó por acá.
    const nowInAccount = inAccount.filter((id) => !remembered.has(id));
    if (nowInAccount.length) {
        await prisma.ingestedOffer.updateMany({
            where: { profileId, externalId: { in: nowInAccount } },
            data: { decision: "IN_ACCOUNT", reason: null },
        });
    }

    // El resto puede cambiar si cambiaron los filtros o los puestos: una consulta por cada resultado distinto
    const groups = new Map<string, { decision: string; reason: string | null; score: number | null; ids: string[] }>();
    for (const offer of repeated) {
        if (keepsDecision(offer)) continue;
        const key = JSON.stringify([offer.decision, offer.reason, offer.score]);
        const group = groups.get(key) ?? { decision: offer.decision, reason: offer.reason, score: offer.score, ids: [] };
        group.ids.push(offer.externalId);
        groups.set(key, group);
    }
    for (const { decision, reason, score, ids } of groups.values()) {
        await prisma.ingestedOffer.updateMany({
            where: { profileId, externalId: { in: ids } },
            data: { ...seenAgain, decision, reason, score },
        });
    }

    return { created, updated: repeated.length };
}

/**
 * Borra las corridas viejas del perfil: las de más de RUN_RETENTION_DAYS y las que pasan de MAX_RUNS_PER_PROFILE.
 * Sin esto la tabla solo se limpiaba al borrar la cuenta.
 */
async function pruneSearchRuns(profileId: string, now: Date): Promise<void> {
    await prisma.searchRun.deleteMany({
        where: { profileId, startedAt: { lt: new Date(now.getTime() - RUN_RETENTION_DAYS * DAY_MS) } },
    });
    // La primera que sobra, de más nueva a más vieja: se borra esa con todas las anteriores
    const [overflow] = await prisma.searchRun.findMany({
        where: { profileId },
        orderBy: { startedAt: "desc" },
        skip: MAX_RUNS_PER_PROFILE,
        take: 1,
        select: { startedAt: true },
    });
    if (overflow) await prisma.searchRun.deleteMany({ where: { profileId, startedAt: { lte: overflow.startedAt } } });
}

/**
 * Guarda la corrida (startedAt lo pone la base), registra sus ofertas, borra las que no se vieron en OFFER_RETENTION_DAYS
 * y las corridas viejas. `now` solo se usa para las fechas de las ofertas y el corte de los borrados.
 */
export async function saveSearchRun(
    profileId: string,
    trigger: RunTrigger,
    result: SearchRunResult,
    durationMs: number,
    now: Date = new Date()
): Promise<void> {
    await prisma.searchRun.create({
        data: {
            profileId,
            trigger,
            durationMs,
            fetched: result.fetched,
            fresh: result.fresh,
            matchedRole: result.matchedRole,
            filtered: result.filtered,
            created: result.created,
            deferred: result.deferred,
            bySource: result.bySource as unknown as Prisma.InputJsonValue,
            errors: result.errors,
        },
    });
    await upsertIngestedOffers(profileId, result.offers, now);
    await prisma.ingestedOffer.deleteMany({
        where: { profileId, lastSeenAt: { lt: new Date(now.getTime() - OFFER_RETENTION_DAYS * DAY_MS) } },
    });
    await pruneSearchRuns(profileId, now);
}

/**
 * Deja en las estadísticas una corrida que no llegó a terminar (se cortó por tiempo o falló), con lo que pasó en
 * `errors`. Sin fuentes ni ofertas: no llegó a decidir nada. Antes esas corridas no dejaban ningún rastro y un
 * perfil que se cortaba todos los días parecía, simplemente, no tener búsquedas.
 */
export async function saveFailedSearchRun(
    profileId: string,
    trigger: RunTrigger,
    message: string,
    durationMs: number,
    now: Date = new Date()
): Promise<void> {
    await prisma.searchRun.create({
        data: {
            profileId,
            trigger,
            durationMs,
            fetched: 0,
            fresh: 0,
            matchedRole: 0,
            filtered: 0,
            created: 0,
            deferred: 0,
            bySource: {},
            errors: [message],
        },
    });
    await pruneSearchRuns(profileId, now);
}
