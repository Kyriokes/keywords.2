import { timingSafeEqual } from "node:crypto";
import prisma from "@/lib/prisma";
import { runScheduledSearch, type FetchCache } from "@/lib/ingest/run";
import { SEARCH_SETTINGS_SELECT } from "@/lib/ingest/settings";

// Búsqueda diaria de ofertas para todos los que la activaron. La llama el cron de Vercel
// (vercel.json) con `Authorization: Bearer $CRON_SECRET`; es ruta pública en el proxy.

export const maxDuration = 300;

// Margen antes del límite de la función: los que no entran hoy van primero mañana
const TIME_BUDGET_MS = 240_000;
// Tope de un perfil: uno solo no se puede llevar todo el tiempo de los demás
const PROFILE_TIMEOUT_MS = 90_000;
// Con menos que esto no se empieza otro perfil: se lo cortaría por la mitad
const MIN_PROFILE_MS = 30_000;

function isAuthorized(request: Request): boolean {
    const secret = process.env.CRON_SECRET;
    if (!secret) return false;
    const expected = Buffer.from(`Bearer ${secret}`);
    const received = Buffer.from(request.headers.get("authorization") ?? "");
    return received.length === expected.length && timingSafeEqual(received, expected);
}

export async function GET(request: Request) {
    if (!isAuthorized(request)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const started = Date.now();
    const pending = await prisma.jobSearchSettings.findMany({
        where: { enabled: true },
        // Los que hace más tiempo que no se buscan, primero
        orderBy: { lastRunAt: { sort: "asc", nulls: "first" } },
        select: { ...SEARCH_SETTINGS_SELECT, lastRunAt: true },
    });

    const cache: FetchCache = new Map();
    let processed = 0;
    let created = 0;
    let failed = 0;
    for (const settings of pending) {
        const remaining = TIME_BUDGET_MS - (Date.now() - started);
        // Los que no llegan a empezar no se reservan: quedan primeros para la próxima corrida
        if (remaining < MIN_PROFILE_MS) break;
        // Cada perfil reserva su corrida antes de buscar y tiene su propio tope (ver runScheduledSearch)
        const outcome = await runScheduledSearch(settings, cache, Math.min(PROFILE_TIMEOUT_MS, remaining));
        if (outcome.status === "SKIPPED") continue;
        if (outcome.status === "DONE") created += outcome.created;
        else failed++;
        processed++;
    }

    return Response.json({ processed, total: pending.length, created, failed });
}
