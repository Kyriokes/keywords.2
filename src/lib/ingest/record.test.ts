import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
    ingestedOffer: { findMany: vi.fn(), createMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    searchRun: { create: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { MAX_RUNS_PER_PROFILE, saveFailedSearchRun, saveSearchRun, upsertIngestedOffers } from "./record";
import type { IngestedOfferInput } from "./stats";
import type { SearchRunResult } from "./run";

const NOW = new Date("2026-10-21T12:00:00.000Z");
const offer = (externalId: string, fields: Partial<IngestedOfferInput> = {}): IngestedOfferInput => ({
    externalId, source: "remotive", board: null, title: "Full Stack Developer", company: "Acme", location: "Worldwide",
    url: `https://remotive.com/${externalId}`, roleName: "Full Stack Developer", seniority: null, decision: "QUEUED", reason: null, score: 70, ...fields,
});

beforeEach(() => {
    vi.clearAllMocks();
    db.ingestedOffer.createMany.mockResolvedValue({ count: 1 });
    db.ingestedOffer.updateMany.mockResolvedValue({ count: 1 });
    db.searchRun.findMany.mockResolvedValue([]);
});

describe("upsertIngestedOffers", () => {
    it("crea las nuevas y actualiza las conocidas agrupadas por decisión", async () => {
        db.ingestedOffer.findMany.mockResolvedValue([
            { externalId: "remotive:1", decision: "QUEUED" },
            { externalId: "remotive:2", decision: "REJECTED" },
            { externalId: "remotive:3", decision: "REJECTED" },
        ]);

        const result = await upsertIngestedOffers("profile-1", [
            offer("remotive:1", { decision: "IN_ACCOUNT", roleName: null, score: null }),
            offer("remotive:2", { decision: "REJECTED", reason: "Solo para USA", score: null }),
            offer("remotive:3", { decision: "REJECTED", reason: "Solo para USA", score: null }),
            offer("remotive:4"),
        ], NOW);

        expect(db.ingestedOffer.createMany).toHaveBeenCalledWith({
            data: [expect.objectContaining({ profileId: "profile-1", externalId: "remotive:4", decision: "QUEUED", firstSeenAt: NOW, lastSeenAt: NOW })],
            skipDuplicates: true,
        });
        expect(db.ingestedOffer.updateMany.mock.calls).toEqual([
            [{ where: { profileId: "profile-1", externalId: { in: ["remotive:1"] } }, data: { lastSeenAt: NOW, timesSeen: { increment: 1 } } }],
            [{
                where: { profileId: "profile-1", externalId: { in: ["remotive:2", "remotive:3"] } },
                data: { lastSeenAt: NOW, timesSeen: { increment: 1 }, decision: "REJECTED", reason: "Solo para USA", score: null },
            }],
        ]);
        expect(result).toEqual({ created: 1, updated: 3 });
    });

    it("una oferta que la búsqueda había descartado o dejado para después y ahora está en la cuenta queda anotada como en la cuenta", async () => {
        db.ingestedOffer.findMany.mockResolvedValue([
            { externalId: "remotive:1", decision: "PASSES" },
            { externalId: "remotive:2", decision: "REJECTED" },
            { externalId: "remotive:3", decision: "QUEUED" },
            { externalId: "remotive:4", decision: "IN_ACCOUNT" },
        ]);

        await upsertIngestedOffers(
            "profile-1",
            ["remotive:1", "remotive:2", "remotive:3", "remotive:4"].map((id) => offer(id, { decision: "IN_ACCOUNT", roleName: null, score: null })),
            NOW
        );

        // Las que entraron a la cola conservan esa decisión; las otras dos pasan a recordarse como ya vistas en la cuenta
        expect(db.ingestedOffer.updateMany.mock.calls).toEqual([
            [{
                where: { profileId: "profile-1", externalId: { in: ["remotive:1", "remotive:2", "remotive:3", "remotive:4"] } },
                data: { lastSeenAt: NOW, timesSeen: { increment: 1 } },
            }],
            [{ where: { profileId: "profile-1", externalId: { in: ["remotive:1", "remotive:2"] } }, data: { decision: "IN_ACCOUNT", reason: null } }],
        ]);
    });

    it("una repetida no queda como memoria de la cuenta y una memoria no se pisa con una repetida", async () => {
        db.ingestedOffer.findMany.mockResolvedValue([
            { externalId: "remotive:1", decision: "REJECTED", reason: "Solo para USA" },
            { externalId: "remotive:2", decision: "IN_ACCOUNT", reason: null },
            { externalId: "remotive:3", decision: "IN_ACCOUNT", reason: "Repetida: ya está desde Greenhouse" },
        ]);
        const repeated = { decision: "IN_ACCOUNT" as const, reason: "Repetida: ya está desde Greenhouse", score: null };

        await upsertIngestedOffers("profile-1", [
            offer("remotive:1", repeated),
            offer("remotive:2", repeated),
            // La repetida ahora está en la cuenta: pasa a ser memoria
            offer("remotive:3", { decision: "IN_ACCOUNT", reason: null, score: null }),
        ], NOW);

        expect(db.ingestedOffer.updateMany.mock.calls).toEqual([
            [{ where: { profileId: "profile-1", externalId: { in: ["remotive:2", "remotive:3"] } }, data: { lastSeenAt: NOW, timesSeen: { increment: 1 } } }],
            [{ where: { profileId: "profile-1", externalId: { in: ["remotive:3"] } }, data: { decision: "IN_ACCOUNT", reason: null } }],
            [{
                where: { profileId: "profile-1", externalId: { in: ["remotive:1"] } },
                data: { lastSeenAt: NOW, timesSeen: { increment: 1 }, decision: "IN_ACCOUNT", reason: "Repetida: ya está desde Greenhouse", score: null },
            }],
        ]);
    });

    it("sin ofertas no toca la base", async () => {
        expect(await upsertIngestedOffers("profile-1", [], NOW)).toEqual({ created: 0, updated: 0 });
        expect(db.ingestedOffer.findMany).not.toHaveBeenCalled();
    });
});

describe("saveSearchRun", () => {
    const emptyResult = {
        fetched: 0, fresh: 0, matchedRole: 0, filtered: 0, created: 0, autoApproved: 0, deferred: 0, failed: 0, closed: 0, reviewedBoards: [], enriched: 0, decisions: [], errors: [], summary: "",
        offers: [], bySource: {},
    } satisfies SearchRunResult;

    it("borra las corridas del perfil de más de 90 días", async () => {
        await saveSearchRun("profile-1", "MANUAL", emptyResult, 10, NOW);

        expect(db.searchRun.deleteMany).toHaveBeenCalledTimes(1);
        expect(db.searchRun.deleteMany).toHaveBeenCalledWith({
            where: { profileId: "profile-1", startedAt: { lt: new Date("2026-07-23T12:00:00.000Z") } },
        });
    });

    it("no conserva más que las últimas corridas de un perfil, aunque sean recientes", async () => {
        const oldest = new Date("2026-10-01T09:00:00.000Z");
        db.searchRun.findMany.mockResolvedValue([{ startedAt: oldest }]);

        await saveSearchRun("profile-1", "AGENT", emptyResult, 10, NOW);

        // Se busca la primera que sobra, de más nueva a más vieja, y se borra esa con todas las anteriores
        expect(db.searchRun.findMany).toHaveBeenCalledWith({
            where: { profileId: "profile-1" },
            orderBy: { startedAt: "desc" },
            skip: MAX_RUNS_PER_PROFILE,
            take: 1,
            select: { startedAt: true },
        });
        expect(db.searchRun.deleteMany).toHaveBeenLastCalledWith({ where: { profileId: "profile-1", startedAt: { lte: oldest } } });
    });

    it("guarda la corrida con el desglose, registra las ofertas y borra las viejas", async () => {
        db.ingestedOffer.findMany.mockResolvedValue([]);
        const result = {
            fetched: 2, fresh: 2, matchedRole: 1, filtered: 0, created: 1, autoApproved: 0, deferred: 0, failed: 0, closed: 0, reviewedBoards: [], enriched: 0, decisions: [], errors: ["jobicy: 500"], summary: "",
            offers: [offer("remotive:1")],
            bySource: { remotive: { fetched: 2, fresh: 2, matchedRole: 1, passed: 1, rejected: 0, error: null } },
        } satisfies SearchRunResult;

        await saveSearchRun("profile-1", "CRON", result, 1234, NOW);

        expect(db.searchRun.create).toHaveBeenCalledWith({
            data: {
                profileId: "profile-1", trigger: "CRON", durationMs: 1234, fetched: 2, fresh: 2, matchedRole: 1, filtered: 0, created: 1, deferred: 0,
                bySource: result.bySource, errors: ["jobicy: 500"],
            },
        });
        expect(db.ingestedOffer.createMany).toHaveBeenCalled();
        expect(db.ingestedOffer.deleteMany).toHaveBeenCalledWith({
            where: { profileId: "profile-1", lastSeenAt: { lt: new Date("2026-07-23T12:00:00.000Z") } },
        });
    });
});

describe("saveFailedSearchRun", () => {
    it("una corrida que no terminó queda guardada con lo que pasó, sin tocar las ofertas", async () => {
        await saveFailedSearchRun("profile-1", "CRON", "La búsqueda automática se cortó: tardó más de 90 s.", 90_012, NOW);

        expect(db.searchRun.create).toHaveBeenCalledWith({
            data: {
                profileId: "profile-1", trigger: "CRON", durationMs: 90_012, fetched: 0, fresh: 0, matchedRole: 0, filtered: 0, created: 0, deferred: 0,
                bySource: {}, errors: ["La búsqueda automática se cortó: tardó más de 90 s."],
            },
        });
        expect(db.ingestedOffer.createMany).not.toHaveBeenCalled();
        expect(db.ingestedOffer.deleteMany).not.toHaveBeenCalled();
        // También limpia las corridas viejas: un perfil que se corta siempre no junta filas sin fin
        expect(db.searchRun.deleteMany).toHaveBeenCalledWith({
            where: { profileId: "profile-1", startedAt: { lt: new Date("2026-07-23T12:00:00.000Z") } },
        });
    });
});
