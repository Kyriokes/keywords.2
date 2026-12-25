import "server-only";

import { skipApplications } from "@/lib/applications/skip";
import prisma from "@/lib/prisma";
import { LIMITS } from "@/lib/validation";
import { inspectAll, inspectPosting, postingKey, postingRefsOf, type Inspection, type PostingRef } from "./liveness";
import { mapLimit } from "./mapLimit";
import type { AtsSource } from "./sources";
import { sourceLabel } from "./stats";

// Cierra las ofertas de la cola que ya no están publicadas, se siga o no a la empresa. Es la segunda pasada del cron,
// cuando terminaron las búsquedas de todos los perfiles (./batch.ts). Las de las empresas seguidas las compara cada
// búsqueda con la lista de la empresa (closeMissingBoardOffers en ./run.ts).

/** Estados de una oferta que todavía no se envió y que se puede dar por cerrada sin preguntarle al usuario. */
export const OPEN_STATUSES = ["READY", "APPROVED"] as const;
/** Lo que puede tardar un aviso, con todos los pedidos que haga falta hacer. */
export const CHECK_TIMEOUT_MS = 8_000;
/** Ofertas de cada perfil que se revisan por vez. */
const DEFAULT_LIMIT = 20;
const CONCURRENCY = 5;
/** Workable corta por un rato a quien le pide avisos que ya no están: pocos pedidos por corrida, y de a uno. */
const WORKABLE_REQUESTS = 5;
/** Tiempo entre la primera falta y la que la cierra: una API caída un rato puede contestar 404. */
const CONFIRM_AFTER_MS = 12 * 60 * 60 * 1000;

export interface SearchedProfile {
    profileId: string;
    /** Empresas seguidas ("greenhouse:acme") que la búsqueda recién leyó enteras: sus ofertas ya están revisadas. */
    reviewedBoards: readonly string[];
}

export interface CloseDeadOptions {
    limit?: number;
    /** Corta la revisión: no pregunta por más ofertas ni escribe lo que quedó a medias. */
    signal?: AbortSignal;
    now?: Date;
    /** Portales que contestaron 429 en esta corrida: no se les pide más. Los que lo contesten acá se suman. */
    throttled?: Set<AtsSource>;
}

const readOffers = (profileId: string) =>
    prisma.jobApplication.findMany({
        where: { profileId, status: { in: [...OPEN_STATUSES] } },
        select: { id: true, externalId: true, link: true, applyUrl: true, linkCheckedAt: true, linkMissedAt: true, createdAt: true },
        take: LIMITS.applicationsPerProfile,
    });
type Offer = Awaited<ReturnType<typeof readOffers>>[number];

interface Candidate {
    profileId: string;
    offer: Offer;
    refs: PostingRef[];
}

/**
 * Una que nunca se revisó cuenta desde que se cargó: si fueran siempre primero, con muchas nuevas por día las demás no
 * llegarían a su segunda revisión.
 */
const lastSeen = ({ offer }: Candidate) => (offer.linkCheckedAt ?? offer.createdAt).getTime();

/** Las ofertas del perfil por las que se puede preguntar, primero las que hace más que no se ven publicadas. */
async function candidatesOf({ profileId, reviewedBoards }: SearchedProfile): Promise<Candidate[]> {
    return (await readOffers(profileId))
        .filter(({ externalId }) => !reviewedBoards.some((board) => externalId?.startsWith(`${board}:`)))
        .map((offer) => ({ profileId, offer, refs: postingRefsOf(offer) }))
        // De Ashby nunca se sabe que se cerró: preguntar no cambia nada
        .filter(({ refs }) => refs.length > 0 && refs.every(({ source }) => source !== "ashby"))
        .sort((a, b) => lastSeen(a) - lastSeen(b));
}

/**
 * Una de cada perfil por vuelta, empezando por el perfil que hace más que no tuvo su turno: si el tiempo o los pedidos
 * no alcanzan para todos, a los que quedan afuera les toca primero la próxima vez.
 */
function takeTurns(profiles: Candidate[][]): Candidate[] {
    const lastTurn = (candidates: Candidate[]) => Math.max(...candidates.map(({ offer }) => offer.linkCheckedAt?.getTime() ?? 0));
    const queues = profiles
        .filter((candidates) => candidates.length > 0)
        .map((candidates) => ({ candidates, turn: lastTurn(candidates) }))
        .sort((a, b) => a.turn - b.turn || lastSeen(a.candidates[0]) - lastSeen(b.candidates[0]));
    const rounds = Math.max(0, ...queues.map(({ candidates }) => candidates.length));
    return Array.from({ length: rounds }, (_, round) => queues.flatMap(({ candidates }) => candidates[round] ?? [])).flat();
}

/**
 * Con SQL directo: el updateMany de Prisma movería updatedAt, y revisar un link no es movimiento de la postulación. Las
 * fechas van como texto en UTC: como Date, Postgres las pasa a la hora local si la sesión tiene otra zona horaria. Solo si
 * la oferta sigue como se la leyó: si mientras tanto la reabrieron o cambió su link, no se le vuelve a poner la falta.
 */
const saveCheck = ({ profileId, offer }: Candidate, checkedAt: Date, missedAt: Date | null) =>
    prisma.$executeRaw`UPDATE "JobApplication" SET "linkCheckedAt" = CAST(${checkedAt.toISOString()}::text AS TIMESTAMP(3)), "linkMissedAt" = CAST(${missedAt?.toISOString() ?? null}::text AS TIMESTAMP(3)) WHERE "id" = ${offer.id} AND "profileId" = ${profileId} AND "link" IS NOT DISTINCT FROM ${offer.link} AND "applyUrl" IS NOT DISTINCT FROM ${offer.applyUrl} AND "linkMissedAt" IS NOT DISTINCT FROM CAST(${offer.linkMissedAt?.toISOString() ?? null}::text AS TIMESTAMP(3))`;

/**
 * Pregunta por las ofertas READY y APPROVED de los perfiles y descarta (CLOSED) las que faltan por segunda vez, 12 horas
 * después de la primera o más. Ante la duda no cierra nada. Devuelve cuántas cerró de cada perfil que tuvo alguna.
 */
export async function closeDeadPostings(profiles: SearchedProfile[], opts: CloseDeadOptions = {}): Promise<Map<string, number>> {
    const { limit = DEFAULT_LIMIT, signal, now = new Date(), throttled = new Set<AtsSource>() } = opts;
    const closed = new Map<string, number>();
    const asked = new Map<string, number>();
    const count = (counts: Map<string, number>, profileId: string, by: number) => counts.set(profileId, (counts.get(profileId) ?? 0) + by);

    // Un mismo aviso puede estar en la cola de varios perfiles: se pregunta una vez
    const answers = new Map<string, Promise<Inspection>>();
    let workableLeft = WORKABLE_REQUESTS;
    const inspect = (ref: PostingRef): Promise<Inspection> => {
        const key = postingKey(ref);
        let answer = answers.get(key);
        if (!answer) {
            if (throttled.has(ref.source)) return Promise.resolve({ liveness: "UNKNOWN", throttled: true });
            const timeout = AbortSignal.timeout(CHECK_TIMEOUT_MS);
            answer = inspectPosting(ref, {
                signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
                takeRequest: ref.source === "workable" ? () => workableLeft-- > 0 : undefined,
            }).then((result) => {
                if (result.throttled) throttled.add(ref.source);
                return result;
            });
            answers.set(key, answer);
        }
        return answer;
    };

    const review = async (candidate: Candidate) => {
        const { profileId, offer, refs } = candidate;
        if (signal?.aborted || (asked.get(profileId) ?? 0) >= limit) return;
        count(asked, profileId, 1);
        const result = await inspectAll(refs, inspect);
        // No se supo nada de esta: no ocupa lugar ni queda como revisada
        if (result.throttled) count(asked, profileId, -1);
        if (result.throttled || signal?.aborted) return;
        try {
            const missing = result.liveness === "CLOSED";
            if (missing && offer.linkMissedAt && now.getTime() - offer.linkMissedAt.getTime() >= CONFIRM_AFTER_MS) {
                const portals = Array.from(new Set(refs.map(({ source }) => sourceLabel(source))));
                const { skipped } = await skipApplications(
                    profileId,
                    [{ id: offer.id, reason: "CLOSED", detail: `Ya no está publicada en ${portals.join(" ni en ")}` }],
                    OPEN_STATUSES,
                    "LEARNED",
                    { link: offer.link, applyUrl: offer.applyUrl, linkMissedAt: offer.linkMissedAt }
                );
                if (skipped.length) count(closed, profileId, skipped.length);
                return;
            }
            await saveCheck(candidate, now, result.liveness === "OPEN" ? null : (offer.linkMissedAt ?? (missing ? now : null)));
        } catch (error) {
            console.error(`Posting check not saved for ${offer.id}:`, error);
        }
    };

    const candidates = await mapLimit(profiles, CONCURRENCY, async (profile) => {
        if (signal?.aborted) return [];
        return candidatesOf(profile).catch((error): Candidate[] => {
            console.error(`Offers to review not read for ${profile.profileId}:`, error);
            return [];
        });
    });
    // Las de Workable van por su propia fila, de a una
    const usesWorkable = ({ refs }: Candidate) => refs.some(({ source }) => source === "workable");
    await Promise.all([
        mapLimit(takeTurns(candidates.map((list) => list.filter((candidate) => !usesWorkable(candidate)))), CONCURRENCY, review),
        mapLimit(takeTurns(candidates.map((list) => list.filter(usesWorkable))), 1, review),
    ]);
    return closed;
}
