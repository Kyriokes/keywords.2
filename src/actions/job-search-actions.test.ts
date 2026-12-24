import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const session = vi.hoisted(() => ({ auth: vi.fn() }));
const db = vi.hoisted(() => ({
    profile: { findUnique: vi.fn() },
    jobApplication: { findMany: vi.fn() },
    searchRun: { findMany: vi.fn() },
}));
const rateLimit = vi.hoisted(() => ({ isRateLimitedShared: vi.fn() }));
const preview = vi.hoisted(() => ({ previewSearch: vi.fn() }));
const employers = vi.hoisted(() => ({ searchEmployers: vi.fn(), employersByName: vi.fn(), employerName: vi.fn() }));
const settings = vi.hoisted(() => ({ loadSearchSettings: vi.fn() }));

const lock = vi.hoisted(() => ({ withProfileLock: vi.fn() }));
const coverage = vi.hoisted(() => ({ findCoverage: vi.fn() }));
vi.mock("@/lib/profileLock", () => lock);
vi.mock("@/lib/ingest/coverageLookup", () => coverage);
vi.mock("@/auth", () => session);
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/rateLimit", () => rateLimit);
vi.mock("@/lib/ingest/preview", () => preview);
vi.mock("@/lib/ingest/run", () => ({ runSavedSearch: vi.fn() }));
vi.mock("@/lib/ingest/settings", () => ({ ...settings, SEARCH_DEFAULTS: { enabled: false, atsBoards: [] } }));
vi.mock("@/lib/ingest/employers", () => employers);
vi.mock("@/lib/preferences/preferences", () => ({ listPreferences: vi.fn() }));

import { findEmployers, followBoard, getJobSearchSettings, getOfferCoverage, previewJobSearch } from "./job-search-actions";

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

    it("una empresa de HiringRoom queda en minúsculas, como su dirección; las demás, como se escribieron", async () => {
        await previewJobSearch({ ...input, atsBoards: ["HiringRoom:Fravega", "lever:StudioThree"] });

        expect(preview.previewSearch).toHaveBeenCalledWith("profile-1", expect.objectContaining({ atsBoards: ["hiringroom:fravega", "lever:StudioThree"] }));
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

describe("findEmployers", () => {
    const despegar = { source: "lever", board: "despegar", name: "Despegar", follow: "lever:despegar" };
    beforeEach(() => employers.searchEmployers.mockResolvedValue([despegar]));

    it("sin sesión falla y no busca", async () => {
        session.auth.mockResolvedValue(null);

        await expect(findEmployers("despe")).rejects.toThrow("Unauthorized");
        expect(employers.searchEmployers).not.toHaveBeenCalled();
    });

    it("busca en el directorio", async () => {
        await expect(findEmployers("despe")).resolves.toEqual({ ok: true, data: [despegar] });
        expect(employers.searchEmployers).toHaveBeenCalledWith("despe");
    });

    it("admite 60 búsquedas por minuto y perfil", async () => {
        await findEmployers("despe");
        expect(rateLimit.isRateLimitedShared).toHaveBeenCalledWith("find-employers:profile-1", 60, 60_000);

        rateLimit.isRateLimitedShared.mockResolvedValue(true);
        employers.searchEmployers.mockClear();
        await expect(findEmployers("despe")).resolves.toMatchObject({ ok: false, code: "RATE_LIMITED" });
        expect(employers.searchEmployers).not.toHaveBeenCalled();
    });

    it("una consulta de más de 100 caracteres, o que no es texto, no es válida y no gasta del tope", async () => {
        await expect(findEmployers("a".repeat(100))).resolves.toMatchObject({ ok: true });
        rateLimit.isRateLimitedShared.mockClear();

        for (const bad of ["a".repeat(101), 7, null]) {
            await expect(findEmployers(bad as string)).resolves.toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(rateLimit.isRateLimitedShared).not.toHaveBeenCalled();
    });
});

describe("getJobSearchSettings: empresas que dejaron de responder", () => {
    const gone = { fetched: 0, fresh: 0, matchedRole: 0, passed: 0, rejected: 0, error: "404 Not Found", notFound: true };
    const employer = (source: string, board: string) => ({ source, board, name: "Acme Inc", follow: `${source}:${board}` });

    beforeEach(() => {
        settings.loadSearchSettings.mockResolvedValue({ ...input, atsBoards: ["lever:acme", "ashby:acme-labs"], exists: true, lastRunAt: null, lastResult: null });
        db.jobApplication.findMany.mockResolvedValue([]);
        db.searchRun.findMany.mockResolvedValue([1, 2, 3].map(() => ({ bySource: { "lever:acme": gone } })));
        employers.employerName.mockResolvedValue("Acme Inc");
        employers.employersByName.mockResolvedValue([employer("lever", "Acme"), employer("ashby", "acme-labs"), employer("greenhouse", "acme")]);
    });

    it("lee solo las corridas del perfil, de la más nueva a la más vieja", async () => {
        await getJobSearchSettings();

        expect(db.searchRun.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { profileId: "profile-1", NOT: { bySource: { equals: {} } } }, orderBy: { startedAt: "desc" } })
        );
    });

    it("ofrece dónde más está, sin la que no responde ni las que ya sigue", async () => {
        const { deadBoards } = await getJobSearchSettings();

        expect(employers.employerName).toHaveBeenCalledWith("lever:acme");
        expect(employers.employersByName).toHaveBeenCalledWith("Acme Inc");
        expect(deadBoards).toEqual([{ board: "lever:acme", alternatives: [employer("greenhouse", "acme")] }]);
    });

    it("si no está en el directorio, busca por lo que se escribió", async () => {
        employers.employerName.mockResolvedValue(null);
        await getJobSearchSettings();

        expect(employers.employersByName).toHaveBeenCalledWith("acme");
    });

    it("si el directorio no carga, la marca igual y la página no se rompe", async () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        employers.employerName.mockRejectedValue(new Error("sin directorio"));

        await expect(getJobSearchSettings()).resolves.toMatchObject({ deadBoards: [{ board: "lever:acme", alternatives: [] }] });
    });
});

describe("followBoard", () => {
    const tx = { jobSearchSettings: { findUnique: vi.fn(), upsert: vi.fn() } };
    beforeEach(() => {
        lock.withProfileLock.mockImplementation((_profileId: string, fn: (client: typeof tx) => unknown) => fn(tx));
        tx.jobSearchSettings.findUnique.mockResolvedValue({ enabled: true, atsBoards: ["greenhouse:stripe"] });
    });

    it("suma la empresa dentro del candado del perfil, sin tocar el resto de la configuración", async () => {
        await expect(followBoard("Lever:Expana")).resolves.toEqual({ ok: true, data: { enabled: true } });

        expect(lock.withProfileLock).toHaveBeenCalledWith("profile-1", expect.any(Function));
        expect(tx.jobSearchSettings.upsert).toHaveBeenCalledWith({
            where: { profileId: "profile-1" },
            create: { enabled: false, atsBoards: ["greenhouse:stripe", "lever:Expana"], profileId: "profile-1" },
            update: { atsBoards: ["greenhouse:stripe", "lever:Expana"] },
        });
    });

    it("sin configuración guardada la crea con los valores por defecto", async () => {
        tx.jobSearchSettings.findUnique.mockResolvedValue(null);

        await expect(followBoard("lever:acme")).resolves.toEqual({ ok: true, data: { enabled: false } });
        expect(tx.jobSearchSettings.upsert.mock.calls[0][0].create).toEqual({ enabled: false, atsBoards: ["lever:acme"], profileId: "profile-1" });
    });

    it("una que ya sigue (con otras mayúsculas) no se duplica", async () => {
        await expect(followBoard("greenhouse:Stripe")).resolves.toMatchObject({ ok: true });
        expect(tx.jobSearchSettings.upsert).not.toHaveBeenCalled();
    });

    it("con el máximo de empresas avisa y no guarda", async () => {
        tx.jobSearchSettings.findUnique.mockResolvedValue({ enabled: true, atsBoards: Array.from({ length: 30 }, (_, i) => `lever:e${i}`) });

        await expect(followBoard("lever:acme")).resolves.toMatchObject({ ok: false, message: expect.stringContaining("hasta 30 empresas") });
        expect(tx.jobSearchSettings.upsert).not.toHaveBeenCalled();
    });

    it("lo que no es una empresa de un ATS conocido se rechaza", async () => {
        for (const bad of ["acme", "indeed:acme", 3, "lever:" + "a".repeat(200)]) {
            await expect(followBoard(bad as string)).resolves.toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(lock.withProfileLock).not.toHaveBeenCalled();
    });
});

describe("getOfferCoverage", () => {
    it("explica con el perfil de la sesión", async () => {
        const found = { gap: "UNREADABLE_SITE", message: "x", follow: null };
        coverage.findCoverage.mockResolvedValue(found);

        await expect(getOfferCoverage("https://acme.com/1")).resolves.toEqual(found);
        expect(coverage.findCoverage).toHaveBeenCalledWith("profile-1", { link: "https://acme.com/1", applyUrl: undefined });
    });

    it("con algo que no es texto no consulta", async () => {
        await expect(getOfferCoverage({} as unknown as string)).resolves.toBeNull();
        expect(coverage.findCoverage).not.toHaveBeenCalled();
    });
});
