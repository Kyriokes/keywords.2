import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({ jobSearchSettings: { findMany: vi.fn() } }));
const run = vi.hoisted(() => ({ runScheduledSearch: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("./run", () => run);

import { PROFILE_CONCURRENCY, RERUN_AFTER_MS, runDueSearches } from "./batch";

const profiles = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ profileId: `profile-${index + 1}`, lastRunAt: null, sources: ["remotive"], atsBoards: [] }));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let log: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    vi.clearAllMocks();
    run.runScheduledSearch.mockResolvedValue({ status: "DONE", created: 1 });
    log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
    vi.useRealTimers();
    log.mockRestore();
    warn.mockRestore();
});

describe("runDueSearches", () => {
    it("busca a los que les toca, primero a los que hace más que no se buscan", async () => {
        db.jobSearchSettings.findMany.mockResolvedValue(profiles(3));
        const before = Date.now();

        await runDueSearches();

        const [query] = db.jobSearchSettings.findMany.mock.calls[0];
        expect(query.orderBy).toEqual({ lastRunAt: { sort: "asc", nulls: "first" } });
        // Solo los activos que no se buscaron hace poco: así una corrida posterior del mismo día toma lo que quedó
        // afuera en vez de volver a buscarle a todos
        expect(query.where).toEqual({ enabled: true, OR: [{ lastRunAt: null }, { lastRunAt: { lt: expect.any(Date) } }] });
        const cutoff = query.where.OR[1].lastRunAt.lt.getTime();
        expect(cutoff).toBeGreaterThanOrEqual(before - RERUN_AFTER_MS);
        expect(cutoff).toBeLessThanOrEqual(Date.now() - RERUN_AFTER_MS);
        expect(run.runScheduledSearch.mock.calls.map(([settings]) => settings.profileId)).toEqual(["profile-1", "profile-2", "profile-3"]);
    });

    it("busca varios perfiles a la vez, sin pasar del tope", async () => {
        db.jobSearchSettings.findMany.mockResolvedValue(profiles(PROFILE_CONCURRENCY * 3));
        let running = 0;
        let peak = 0;
        run.runScheduledSearch.mockImplementation(async () => {
            peak = Math.max(peak, ++running);
            await sleep(2);
            running--;
            return { status: "DONE", created: 0 };
        });

        const result = await runDueSearches();

        expect(peak).toBe(PROFILE_CONCURRENCY);
        expect(result).toMatchObject({ total: PROFILE_CONCURRENCY * 3, processed: PROFILE_CONCURRENCY * 3, left: 0 });
    });

    it("todos los perfiles de la corrida comparten los pedidos a los portales", async () => {
        db.jobSearchSettings.findMany.mockResolvedValue(profiles(3));

        await runDueSearches();

        const caches = run.runScheduledSearch.mock.calls.map(([, cache]) => cache);
        expect(caches[0]).toBeInstanceOf(Map);
        expect(new Set(caches).size).toBe(1);
    });

    it("cuando se acaba el tiempo no empieza más perfiles y avisa cuántos quedaron afuera", async () => {
        vi.useFakeTimers();
        db.jobSearchSettings.findMany.mockResolvedValue(profiles(6));
        run.runScheduledSearch.mockImplementation(async () => {
            await sleep(500);
            return { status: "DONE", created: 2 };
        });

        const pending = runDueSearches({ budgetMs: 1_000, profileTimeoutMs: 600, minProfileMs: 300, concurrency: 2 });
        await vi.advanceTimersByTimeAsync(2_000);
        const result = await pending;

        // Entran dos tandas de dos; al terminar la segunda ya no queda tiempo para empezar otro
        expect(result).toEqual({ total: 6, processed: 4, created: 8, failed: 0, timedOut: 0, skipped: 0, left: 2 });
        // El tope de cada perfil es el suyo o lo que quede de la corrida, lo que sea menor
        expect(run.runScheduledSearch.mock.calls.map(([, , timeoutMs]) => timeoutMs)).toEqual([600, 600, 500, 500]);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain("4 de 6 perfiles");
        expect(warn.mock.calls[0][0]).toContain("2 no llegaron a empezar");
    });

    it("cuenta por separado las que fallaron, las que se cortaron por tiempo y las que ya había tomado otra corrida", async () => {
        db.jobSearchSettings.findMany.mockResolvedValue(profiles(5));
        run.runScheduledSearch
            .mockResolvedValueOnce({ status: "DONE", created: 3 })
            .mockResolvedValueOnce({ status: "TIMEOUT" })
            .mockResolvedValueOnce({ status: "FAILED" })
            .mockResolvedValueOnce({ status: "SKIPPED" })
            .mockResolvedValueOnce({ status: "DONE", created: 1 });

        const result = await runDueSearches();

        // `failed` son todas las que no terminaron bien; `timedOut`, las que de esas se cortaron por tiempo
        expect(result).toEqual({ total: 5, processed: 4, created: 4, failed: 2, timedOut: 1, skipped: 1, left: 0 });
        expect(warn.mock.calls[0][0]).toContain("4 de 5 perfiles");
    });

    it("si todo terminó bien lo deja dicho en el log, sin alarma", async () => {
        db.jobSearchSettings.findMany.mockResolvedValue(profiles(2));

        await runDueSearches();

        expect(warn).not.toHaveBeenCalled();
        expect(log.mock.calls[0][0]).toContain("2 de 2 perfiles");
    });

    it("un perfil que rompe de una forma inesperada cuenta como fallado y los demás siguen", async () => {
        db.jobSearchSettings.findMany.mockResolvedValue(profiles(3));
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        run.runScheduledSearch.mockRejectedValueOnce(new Error("inesperado"));

        const result = await runDueSearches();

        expect(result).toMatchObject({ total: 3, processed: 3, created: 2, failed: 1, left: 0 });
        error.mockRestore();
    });

    it("sin perfiles para buscar no hace nada", async () => {
        db.jobSearchSettings.findMany.mockResolvedValue([]);

        await expect(runDueSearches()).resolves.toEqual({ total: 0, processed: 0, created: 0, failed: 0, timedOut: 0, skipped: 0, left: 0 });
        expect(run.runScheduledSearch).not.toHaveBeenCalled();
    });
});
