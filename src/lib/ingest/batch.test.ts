import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({ jobSearchSettings: { findMany: vi.fn(), updateMany: vi.fn() } }));
const run = vi.hoisted(() => ({ runScheduledSearch: vi.fn() }));
const closeDeadPostings = vi.hoisted(() => vi.fn<typeof import("./closeDead").closeDeadPostings>());

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("./run", () => run);
vi.mock("./closeDead", () => ({ CHECK_TIMEOUT_MS: 8_000, closeDeadPostings }));

import { PROFILE_CONCURRENCY, RERUN_AFTER_MS, runDueSearches } from "./batch";
import { closedNote } from "./summary";

const profiles = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ profileId: `profile-${index + 1}`, lastRunAt: null, sources: ["remotive"], atsBoards: [] }));
const done = (created: number, fields: Record<string, unknown> = {}) => ({ status: "DONE", created, closed: 0, summary: "Resumen.", reviewedBoards: [], ...fields });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let log: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    vi.clearAllMocks();
    run.runScheduledSearch.mockResolvedValue(done(1));
    closeDeadPostings.mockResolvedValue(new Map());
    db.jobSearchSettings.updateMany.mockResolvedValue({ count: 1 });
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
            return done(0);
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
            return done(2);
        });

        const pending = runDueSearches({ budgetMs: 1_000, profileTimeoutMs: 600, minProfileMs: 300, concurrency: 2 });
        await vi.advanceTimersByTimeAsync(2_000);
        const result = await pending;

        // Entran dos tandas de dos; al terminar la segunda ya no queda tiempo para empezar otro
        expect(result).toEqual({ total: 6, processed: 4, created: 8, failed: 0, timedOut: 0, skipped: 0, left: 2, closed: 0 });
        // El tope de cada perfil es el suyo o lo que quede de la corrida, lo que sea menor
        expect(run.runScheduledSearch.mock.calls.map(([, , timeoutMs]) => timeoutMs)).toEqual([600, 600, 500, 500]);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain("4 de 6 perfiles");
        expect(warn.mock.calls[0][0]).toContain("2 no llegaron a empezar");
    });

    it("cuenta por separado las que fallaron, las que se cortaron por tiempo y las que ya había tomado otra corrida", async () => {
        db.jobSearchSettings.findMany.mockResolvedValue(profiles(5));
        run.runScheduledSearch
            .mockResolvedValueOnce(done(3))
            .mockResolvedValueOnce({ status: "TIMEOUT" })
            .mockResolvedValueOnce({ status: "FAILED" })
            .mockResolvedValueOnce({ status: "SKIPPED" })
            .mockResolvedValueOnce(done(1));

        const result = await runDueSearches();

        // `failed` son todas las que no terminaron bien; `timedOut`, las que de esas se cortaron por tiempo
        expect(result).toEqual({ total: 5, processed: 4, created: 4, failed: 2, timedOut: 1, skipped: 1, left: 0, closed: 0 });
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

        await expect(runDueSearches()).resolves.toEqual({ total: 0, processed: 0, created: 0, failed: 0, timedOut: 0, skipped: 0, left: 0, closed: 0 });
        expect(run.runScheduledSearch).not.toHaveBeenCalled();
    });

    describe("segunda pasada: las ofertas que ya no están publicadas", () => {
        it("corre cuando terminaron todas las búsquedas, con los perfiles que terminaron bien", async () => {
            db.jobSearchSettings.findMany.mockResolvedValue(profiles(4));
            const order: string[] = [];
            run.runScheduledSearch.mockImplementation(async ({ profileId }: { profileId: string }) => {
                await sleep(profileId === "profile-1" ? 10 : 1);
                order.push(profileId);
                if (profileId === "profile-2") return { status: "TIMEOUT" };
                if (profileId === "profile-3") return { status: "SKIPPED" };
                return done(1, { reviewedBoards: [`greenhouse:${profileId}`] });
            });
            closeDeadPostings.mockImplementation(async () => (order.push("revisa"), new Map()));

            await runDueSearches();

            expect(order.slice(-2)).toEqual(["profile-1", "revisa"]);
            expect(closeDeadPostings).toHaveBeenCalledTimes(1);
            const [searched, opts] = closeDeadPostings.mock.calls[0];
            expect(searched.map(({ profileId, reviewedBoards }) => [profileId, reviewedBoards]).sort()).toEqual([
                ["profile-1", ["greenhouse:profile-1"]],
                ["profile-4", ["greenhouse:profile-4"]],
            ]);
            expect(opts?.signal).toBeInstanceOf(AbortSignal);
        });

        it("los portales que contestaron 429 en las búsquedas llegan anotados a la revisión", async () => {
            db.jobSearchSettings.findMany.mockResolvedValue(profiles(2));
            run.runScheduledSearch.mockImplementation(async (settings, _cache, _timeout, throttled) => {
                if (settings.profileId === "profile-1") throttled.add("workable");
                return done(0);
            });

            await runDueSearches();

            expect(closeDeadPostings.mock.calls[0][1]?.throttled).toEqual(new Set(["workable"]));
        });

        it("las que cerró se suman al resumen del perfil, si sigue siendo el de esta búsqueda", async () => {
            db.jobSearchSettings.findMany.mockResolvedValue(profiles(2));
            run.runScheduledSearch.mockResolvedValue(done(1, { closed: 1, summary: `2 nuevas en la cola.${closedNote(1)}` }));
            closeDeadPostings.mockResolvedValue(new Map([["profile-2", 2]]));

            await expect(runDueSearches()).resolves.toMatchObject({ created: 2, closed: 2 });

            expect(db.jobSearchSettings.updateMany.mock.calls).toEqual([
                [
                    {
                        where: { profileId: "profile-2", lastResult: `2 nuevas en la cola.${closedNote(1)}` },
                        data: { lastResult: `2 nuevas en la cola.${closedNote(3)}` },
                    },
                ],
            ]);
        });

        it("si falla, las búsquedas quedan como estaban", async () => {
            const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
            db.jobSearchSettings.findMany.mockResolvedValue(profiles(2));
            closeDeadPostings.mockRejectedValueOnce(new Error("db down"));

            await expect(runDueSearches()).resolves.toMatchObject({ processed: 2, created: 2, failed: 0, closed: 0 });
            expect(db.jobSearchSettings.updateMany).not.toHaveBeenCalled();

            // Un resumen que no se pudo escribir no se lleva puesto al de otro perfil ni a la cuenta
            closeDeadPostings.mockResolvedValue(new Map([["profile-1", 1], ["profile-2", 1]]));
            db.jobSearchSettings.updateMany.mockRejectedValueOnce(new Error("db down"));
            await expect(runDueSearches()).resolves.toMatchObject({ processed: 2, failed: 0, closed: 2 });
            expect(db.jobSearchSettings.updateMany).toHaveBeenCalledTimes(2);
            error.mockRestore();
        });

        it("usa el tiempo que queda del cron, y si no queda no revisa nada y lo dice en el log", async () => {
            const timeout = vi.spyOn(AbortSignal, "timeout");
            db.jobSearchSettings.findMany.mockResolvedValue(profiles(1));

            await runDueSearches({ reviewUntilMs: 30_000 });
            expect(timeout.mock.calls.at(-1)![0]).toBeGreaterThan(29_000);
            expect(timeout.mock.calls.at(-1)![0]).toBeLessThanOrEqual(30_000);

            closeDeadPostings.mockClear();
            await runDueSearches({ reviewUntilMs: 7_000 });
            expect(closeDeadPostings).not.toHaveBeenCalled();
            expect(warn.mock.calls.at(-1)![0]).toContain("No quedó tiempo para revisar");
            timeout.mockRestore();
        });

        it("si ninguna búsqueda terminó bien no hay nada que revisar", async () => {
            db.jobSearchSettings.findMany.mockResolvedValue(profiles(1));
            run.runScheduledSearch.mockResolvedValue({ status: "FAILED" });

            await runDueSearches();

            expect(closeDeadPostings).not.toHaveBeenCalled();
        });
    });
});
