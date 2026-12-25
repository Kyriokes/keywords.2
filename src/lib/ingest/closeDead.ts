import "server-only";

import { skipApplications } from "@/lib/applications/skip";
import prisma from "@/lib/prisma";
import { LIMITS } from "@/lib/validation";
import { inspectPosting, postingRefOf, type PostingRef } from "./liveness";
import { mapLimit } from "./mapLimit";
import { sourceLabel } from "./stats";

// Cierra las ofertas de la cola que ya no están publicadas, se siga o no a la empresa. Las de las empresas seguidas
// las compara la búsqueda con la lista de cada una (closeMissingBoardOffers en ./run.ts).

/** Estados de una oferta que todavía no se envió y que se puede dar por cerrada sin preguntarle al usuario. */
export const OPEN_STATUSES = ["READY", "APPROVED"] as const;
/** Lo que puede tardar una publicación, con todos los pedidos que haga falta hacer. */
export const CHECK_TIMEOUT_MS = 8_000;
/** Ofertas que se revisan por vez. */
const DEFAULT_LIMIT = 20;
const CONCURRENCY = 5;
/** Tiempo entre la primera falta y la que la cierra: una API caída un rato puede contestar 404. */
const CONFIRM_AFTER_MS = 12 * 60 * 60 * 1000;

export interface CloseDeadOptions {
    limit?: number;
    /** Corta la revisión: no pregunta por más ofertas ni escribe lo que quedó a medias. */
    signal?: AbortSignal;
    now?: Date;
    /** Empresas seguidas ("greenhouse:acme") que la búsqueda recién leyó enteras: sus ofertas ya están revisadas. */
    reviewedBoards?: readonly string[];
}

/**
 * Con SQL directo: el updateMany de Prisma movería updatedAt, y revisar un link no es movimiento de la postulación. Las
 * fechas van como texto en UTC: como Date, Postgres las pasa a la hora local si la sesión tiene otra zona horaria.
 */
const saveCheck = (profileId: string, id: string, checkedAt: Date, missedAt: Date | null) =>
    prisma.$executeRaw`UPDATE "JobApplication" SET "linkCheckedAt" = CAST(${checkedAt.toISOString()}::text AS TIMESTAMP(3)), "linkMissedAt" = CAST(${missedAt?.toISOString() ?? null}::text AS TIMESTAMP(3)) WHERE "id" = ${id} AND "profileId" = ${profileId}`;

/**
 * Pregunta por las ofertas READY y APPROVED del perfil que hace más que no se ven publicadas y descarta (CLOSED) las
 * que faltan por segunda vez, 12 horas después de la primera o más. Ante la duda no cierra nada. Devuelve cuántas cerró.
 */
export async function closeDeadPostings(profileId: string, opts: CloseDeadOptions = {}): Promise<number> {
    const { limit = DEFAULT_LIMIT, signal, now = new Date(), reviewedBoards = [] } = opts;
    const rows = await prisma.jobApplication.findMany({
        where: { profileId, status: { in: [...OPEN_STATUSES] } },
        select: { id: true, externalId: true, link: true, applyUrl: true, linkCheckedAt: true, linkMissedAt: true, createdAt: true },
        take: LIMITS.applicationsPerProfile,
    });
    // Una que nunca se revisó cuenta desde que se cargó: si fueran siempre primero, con muchas nuevas por día las demás
    // no llegarían a su segunda revisión
    const lastSeen = (row: (typeof rows)[number]) => (row.linkCheckedAt ?? row.createdAt).getTime();
    const candidates = rows
        .filter(({ externalId }) => !reviewedBoards.some((board) => externalId?.startsWith(`${board}:`)))
        .map((row) => ({ row, ref: postingRefOf(row) }))
        // De Ashby nunca se sabe que se cerró: preguntar no cambia nada
        .filter((item): item is { row: (typeof rows)[number]; ref: PostingRef } => item.ref !== null && item.ref.source !== "ashby")
        .sort((a, b) => lastSeen(a.row) - lastSeen(b.row));

    let asked = 0;
    let closed = 0;
    const throttled = new Set<string>();
    await mapLimit(candidates, CONCURRENCY, async ({ row, ref }) => {
        if (signal?.aborted || asked >= limit || throttled.has(ref.source)) return;
        asked++;
        const timeout = AbortSignal.timeout(CHECK_TIMEOUT_MS);
        const result = await inspectPosting(ref, signal ? AbortSignal.any([signal, timeout]) : timeout);
        if (result.throttled) throttled.add(ref.source);
        if (signal?.aborted) return;
        try {
            const missing = result.liveness === "CLOSED";
            const missedAt = result.liveness === "OPEN" ? null : (row.linkMissedAt ?? (missing ? now : null));
            const confirmed = missing && missedAt !== null && now.getTime() - missedAt.getTime() >= CONFIRM_AFTER_MS;
            if (confirmed) {
                const detail = `Ya no está publicada en ${sourceLabel(ref.source)}`;
                const { skipped } = await skipApplications(profileId, [{ id: row.id, reason: "CLOSED", detail }], OPEN_STATUSES);
                closed += skipped.length;
            }
            // Una que se cerró empieza de cero si el usuario la devuelve a la cola
            await saveCheck(profileId, row.id, now, confirmed ? null : missedAt);
        } catch (error) {
            console.error(`Posting check not saved for ${row.id}:`, error);
        }
    });
    return closed;
}
