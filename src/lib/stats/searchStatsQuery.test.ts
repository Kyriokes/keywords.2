import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
    ingestedOffer: { findMany: vi.fn() },
    jobApplication: { findMany: vi.fn() },
    searchRun: { findMany: vi.fn(), findFirst: vi.fn() },
    applicationAnswer: { findMany: vi.fn() },
    answerTemplate: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { emptySourceStats } from "@/lib/ingest/stats";
import { loadSearchStats } from "./searchStatsQuery";

const NOW = new Date("2026-10-21T12:00:00.000Z");
const run = (fields: Record<string, unknown> = {}) => ({
    startedAt: new Date("2026-10-20T09:00:00.000Z"), trigger: "CRON", fetched: 40, fresh: 5, created: 2, deferred: 0, durationMs: 9000, errors: [], bySource: {}, ...fields,
});
/** Lo que anotó de cada fuente la última búsqueda que llegó a consultarlas. */
const COMPLETE_SOURCES = {
    remotive: { ...emptySourceStats(), error: "503 Service Unavailable (https://remotive.com/api/remote-jobs?limit=200)" },
    "greenhouse:stripe": { ...emptySourceStats(), error: "404 Not Found (https://boards-api.greenhouse.io/v1/boards/stripe/jobs)" },
    "greenhouse:clara": { ...emptySourceStats(), fetched: 3 },
};
const CUT = "La búsqueda automática se cortó: tardó más de 40 s.";

beforeEach(() => {
    vi.clearAllMocks();
    db.ingestedOffer.findMany.mockResolvedValue([]);
    db.jobApplication.findMany.mockResolvedValue([]);
    db.searchRun.findMany.mockResolvedValue([]);
    db.searchRun.findFirst.mockResolvedValue(null);
    db.applicationAnswer.findMany.mockResolvedValue([]);
    db.answerTemplate.findMany.mockResolvedValue([]);
});

describe("loadSearchStats", () => {
    it("el estado por portal sale de la última búsqueda que consultó fuentes, no de una que se cortó después", async () => {
        const cut = run({ startedAt: new Date("2026-10-21T09:00:00.000Z"), fetched: 0, fresh: 0, created: 0, durationMs: 40000, errors: [CUT] });
        const complete = run({ bySource: COMPLETE_SOURCES, errors: ["remotive: 503 Service Unavailable"] });
        db.searchRun.findMany.mockResolvedValue([cut, complete]);
        db.searchRun.findFirst.mockResolvedValue({ bySource: COMPLETE_SOURCES });

        const stats = await loadSearchStats("profile-1", 30, NOW);

        expect(stats.sources.map((source) => [source.source, source.lastError])).toEqual([
            ["greenhouse", "stripe: 404 Not Found"],
            ["remotive", "503 Service Unavailable"],
        ]);
        // La misma condición que usa la búsqueda para "la anterior": la última que trae fuentes
        expect(db.searchRun.findFirst).toHaveBeenCalledWith({
            where: { profileId: "profile-1", NOT: { bySource: { equals: {} } } },
            orderBy: { startedAt: "desc" },
            select: { bySource: true },
        });
        // La corrida cortada sigue en la lista de últimas búsquedas, con su motivo
        expect(stats.runs.map((item) => [item.startedAt, item.errors])).toEqual([
            ["2026-10-21T09:00:00.000Z", [CUT]],
            ["2026-10-20T09:00:00.000Z", ["remotive: 503 Service Unavailable"]],
        ]);
        expect(stats.emptyReason).toBeNull();
    });

    it("si ninguna búsqueda llegó a consultar fuentes, la tabla de portales queda sin errores y las corridas se listan igual", async () => {
        db.searchRun.findMany.mockResolvedValue([run({ fetched: 0, fresh: 0, created: 0, errors: [CUT] })]);
        db.ingestedOffer.findMany.mockResolvedValue([
            { source: "remotive", board: null, company: "Acme", roleName: "Full Stack Developer", decision: "QUEUED", reason: null, score: 60 },
        ]);

        const stats = await loadSearchStats("profile-1", 30, NOW);

        expect(stats.sources.map((source) => [source.source, source.lastError])).toEqual([["remotive", null]]);
        expect(stats.runs).toHaveLength(1);
        expect(stats.runs[0].errors).toEqual([CUT]);
    });

    it("cuenta como entrevista la que llegó a entrevista según su historial", async () => {
        db.jobApplication.findMany.mockResolvedValue([
            { source: "remotive", status: "REJECTED", company: null, skipReason: null, skipDetail: null, events: [{ type: "STATUS", status: "INTERVIEW" }] },
        ]);

        const stats = await loadSearchStats("profile-1", 30, NOW);

        expect(stats.funnel.interviews).toBe(1);
        const { select } = db.jobApplication.findMany.mock.calls[0][0];
        expect(select.events).toEqual({
            where: { type: "STATUS" },
            orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
            select: { type: true, status: true },
        });
    });

    it("un valor inesperado en la columna de fuentes no rompe las estadísticas", async () => {
        db.searchRun.findMany.mockResolvedValue([run()]);
        db.searchRun.findFirst.mockResolvedValue({ bySource: ["remotive"] });

        const stats = await loadSearchStats("profile-1", 30, NOW);

        expect(stats.sources).toEqual([]);
    });
});
