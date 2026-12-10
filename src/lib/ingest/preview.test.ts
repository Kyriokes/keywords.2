import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const run = vi.hoisted(() => ({ runJobSearch: vi.fn() }));
const rateLimit = vi.hoisted(() => ({ isRateLimitedShared: vi.fn() }));

vi.mock("./run", () => run);
vi.mock("@/lib/rateLimit", () => rateLimit);

import {
    PREVIEW_AGGREGATOR_LOADS,
    PREVIEW_ATS_LOADS,
    PREVIEW_SOURCE_WINDOW_MS,
    PREVIEW_TIMEOUT_MS,
    previewSearch,
} from "./preview";

const settings = {
    sources: ["remotive"], atsBoards: ["greenhouse:acme"], minScore: 40, maxPerRun: 10, workModes: ["REMOTE"], seniorityPolicy: "FLEXIBLE", minRelocationSalaryUsd: null,
};
const RESULT = { summary: "4 ofertas revisadas", decisions: [{ externalId: "remotive:1" }], errors: ["jobicy: 500"], created: 0 };
/** Las opciones con las que se llamó a la búsqueda. */
const optionsOf = (call = 0) => run.runJobSearch.mock.calls[call][3];

beforeEach(() => {
    vi.clearAllMocks();
    run.runJobSearch.mockResolvedValue(RESULT);
    rateLimit.isRateLimitedShared.mockResolvedValue(false);
});
afterEach(() => vi.useRealTimers());

describe("previewSearch", () => {
    it("busca sin guardar nada y devuelve el resumen, las decisiones y las fuentes que fallaron", async () => {
        const result = await previewSearch("profile-1", settings);

        expect(result).toEqual({ ok: true, data: { summary: RESULT.summary, decisions: RESULT.decisions, errors: RESULT.errors } });
        expect(run.runJobSearch).toHaveBeenCalledWith("profile-1", settings, expect.any(Map), expect.objectContaining({ dryRun: true }));
    });

    it("todas las pruebas leen del mismo caché de respuestas, pero cada una espera sus propios pedidos", async () => {
        await previewSearch("profile-1", settings);
        await previewSearch("profile-2", settings);

        expect(optionsOf(0).listings).toBeDefined();
        expect(optionsOf(1).listings).toBe(optionsOf(0).listings);
        expect(run.runJobSearch.mock.calls[1][2]).not.toBe(run.runJobSearch.mock.calls[0][2]);
    });

    it("cada fuente tiene un tope global de consultas, compartido entre todos los usuarios", async () => {
        await previewSearch("profile-1", settings);
        const { admit } = optionsOf();

        await expect(admit("remotive")).resolves.toBeUndefined();
        await expect(admit("greenhouse")).resolves.toBeUndefined();

        // La clave es la fuente, no el perfil; un ATS admite más porque cada empresa es una consulta
        expect(rateLimit.isRateLimitedShared.mock.calls).toEqual([
            ["job-search-preview-source:remotive", PREVIEW_AGGREGATOR_LOADS, PREVIEW_SOURCE_WINDOW_MS],
            ["job-search-preview-source:greenhouse", PREVIEW_ATS_LOADS, PREVIEW_SOURCE_WINDOW_MS],
        ]);
        expect(PREVIEW_ATS_LOADS).toBeGreaterThan(PREVIEW_AGGREGATOR_LOADS);
    });

    it("una fuente que pasó su tope se rechaza con un mensaje para el usuario", async () => {
        await previewSearch("profile-1", settings);
        rateLimit.isRateLimitedShared.mockResolvedValue(true);

        await expect(optionsOf().admit("remotive")).rejects.toThrow(/demasiadas veces/);
    });

    it("tiene un tope de tiempo: pasado ese tiempo corta los pedidos y avisa, en vez de seguir buscando", async () => {
        vi.useFakeTimers();
        run.runJobSearch.mockImplementation(
            (_profileId: string, _settings: unknown, _cache: unknown, opts: { signal: AbortSignal }) =>
                new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(opts.signal.reason), { once: true }))
        );

        const pending = previewSearch("profile-1", settings);
        await vi.advanceTimersByTimeAsync(PREVIEW_TIMEOUT_MS - 1);
        expect(optionsOf().signal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);

        await expect(pending).resolves.toMatchObject({ ok: false, code: "TIMEOUT" });
        // El corte llega hasta los pedidos en vuelo: el caché de pedidos es solo de esta prueba
        expect(optionsOf().abortRequests).toBe(true);
    });

    it("un error que no es el corte por tiempo no se disfraza de demora", async () => {
        run.runJobSearch.mockRejectedValue(new Error("db down"));

        await expect(previewSearch("profile-1", settings)).rejects.toThrow("db down");
    });
});
