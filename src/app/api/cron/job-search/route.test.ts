import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const batch = vi.hoisted(() => ({ runDueSearches: vi.fn() }));
vi.mock("@/lib/ingest/batch", () => batch);

import { GET } from "./route";

const SUMMARY = { total: 3, processed: 2, created: 5, failed: 0, timedOut: 0, skipped: 0, left: 1 };
const request = (authorization?: string, path = "/api/cron/job-search") =>
    new Request(`https://keywords.example${path}`, { headers: authorization ? { authorization } : {} });

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", "secreto-de-prueba");
    batch.runDueSearches.mockResolvedValue(SUMMARY);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/cron/job-search", () => {
    it("sin el secreto del cron no busca nada", async () => {
        for (const authorization of [undefined, "Bearer otro-secreto", "secreto-de-prueba"]) {
            const response = await GET(request(authorization));
            expect(response.status).toBe(401);
        }
        expect(batch.runDueSearches).not.toHaveBeenCalled();
    });

    it("si el secreto no está configurado, no deja pasar a nadie", async () => {
        vi.stubEnv("CRON_SECRET", "");

        expect((await GET(request("Bearer "))).status).toBe(401);
        expect(batch.runDueSearches).not.toHaveBeenCalled();
    });

    it("con el secreto corre la búsqueda y devuelve cuántos perfiles se procesaron del total", async () => {
        const response = await GET(request("Bearer secreto-de-prueba"));

        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toEqual(SUMMARY);
        expect(batch.runDueSearches).toHaveBeenCalledTimes(1);
    });

    it("las corridas siguientes del día llegan a la misma ruta con otra etiqueta", async () => {
        const response = await GET(request("Bearer secreto-de-prueba", "/api/cron/job-search?tanda=2"));

        expect(response.status).toBe(200);
        expect(batch.runDueSearches).toHaveBeenCalledTimes(1);
    });
});
