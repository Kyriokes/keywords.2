import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const session = vi.hoisted(() => ({ auth: vi.fn() }));
const db = vi.hoisted(() => ({ profile: { findUnique: vi.fn() } }));
const rateLimit = vi.hoisted(() => ({ isRateLimitedShared: vi.fn() }));
const preview = vi.hoisted(() => ({ previewSearch: vi.fn() }));

vi.mock("@/auth", () => session);
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/rateLimit", () => rateLimit);
vi.mock("@/lib/ingest/preview", () => preview);
vi.mock("@/lib/ingest/run", () => ({ runSavedSearch: vi.fn() }));
vi.mock("@/lib/ingest/settings", () => ({ loadSearchSettings: vi.fn() }));
vi.mock("@/lib/preferences/preferences", () => ({ listPreferences: vi.fn() }));

import { previewJobSearch } from "./job-search-actions";

type PreviewInput = Parameters<typeof previewJobSearch>[0];

const input: PreviewInput = {
    enabled: true,
    sources: ["remotive", "portal-inventado"],
    atsBoards: ["greenhouse:acme"],
    minScore: 40,
    maxPerRun: 10,
    workModes: ["REMOTE"],
    seniorityPolicy: "FLEXIBLE",
    minRelocationSalaryUsd: null,
    autoApproveMinScore: null,
    minSalaryUsdMonthly: null,
    minSalaryArsMonthly: null,
    maxPerCompanyPerMonth: 2,
};
const PREVIEW = { ok: true, data: { summary: "4 ofertas revisadas", decisions: [], errors: [] } };

beforeEach(() => {
    vi.clearAllMocks();
    session.auth.mockResolvedValue({ user: { id: "user-1" } });
    db.profile.findUnique.mockResolvedValue({ id: "profile-1" });
    rateLimit.isRateLimitedShared.mockResolvedValue(false);
    preview.previewSearch.mockResolvedValue(PREVIEW);
});

describe("previewJobSearch", () => {
    it("sin sesión no prueba nada", async () => {
        session.auth.mockResolvedValue(null);

        await expect(previewJobSearch(input)).rejects.toThrow("Unauthorized");
        expect(preview.previewSearch).not.toHaveBeenCalled();
    });

    it("prueba con la configuración validada del perfil de la sesión", async () => {
        await expect(previewJobSearch(input)).resolves.toEqual(PREVIEW);

        expect(db.profile.findUnique).toHaveBeenCalledWith({ where: { userId: "user-1" }, select: { id: true } });
        // Las fuentes que no existen se sacan antes de buscar
        expect(preview.previewSearch).toHaveBeenCalledWith("profile-1", expect.objectContaining({ sources: ["remotive"], atsBoards: ["greenhouse:acme"] }));
    });

    it("una configuración que no es válida no llega a consultar ningún portal ni gasta del tope", async () => {
        for (const bad of [{ ...input, atsBoards: ["no-es-un-ats:acme"] }, { ...input, minScore: "40" }, null]) {
            const result = await previewJobSearch(bad as PreviewInput);
            expect(result).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(rateLimit.isRateLimitedShared).not.toHaveBeenCalled();
        expect(preview.previewSearch).not.toHaveBeenCalled();
    });

    it("admite unas pocas pruebas por perfil cada media hora, contadas entre todas las instancias", async () => {
        await previewJobSearch(input);

        expect(rateLimit.isRateLimitedShared).toHaveBeenCalledTimes(1);
        const [key, max, windowMs] = rateLimit.isRateLimitedShared.mock.calls[0];
        expect(key).toBe("job-search-preview:profile-1");
        // Antes eran 5 cada 10 minutos (30 por hora)
        expect(max / windowMs).toBeLessThan(5 / (10 * 60 * 1000) / 2);
        expect(windowMs).toBe(30 * 60 * 1000);
    });

    it("pasado el tope no prueba y lo dice", async () => {
        rateLimit.isRateLimitedShared.mockResolvedValue(true);

        await expect(previewJobSearch(input)).resolves.toMatchObject({ ok: false, code: "TOO_SOON" });
        expect(preview.previewSearch).not.toHaveBeenCalled();
    });
});
