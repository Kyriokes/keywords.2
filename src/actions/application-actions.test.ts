import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    profile: { findUnique: vi.fn() },
    jobApplication: { findMany: vi.fn() },
}));
const mocks = vi.hoisted(() => ({ auth: vi.fn() }));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/ia/providerManager", () => ({ providerManager: { recordFeedback: vi.fn() } }));
vi.mock("@/lib/keywords/dictionary", () => ({ deleteOrphanKeywords: vi.fn(), keywordName: vi.fn() }));
vi.mock("@/lib/rateLimit", () => ({ isRateLimitedShared: vi.fn() }));
vi.mock("@/lib/applications/changeStatus", () => ({ changeApplicationStatus: vi.fn() }));
vi.mock("@/lib/applications/create", () => ({ createApplicationFromWeb: vi.fn() }));

import { DESCRIPTIONS_BATCH_SIZE } from "@/lib/applications/descriptions";
import { LIMITS } from "@/lib/validation";
import { getApplicationDescriptions, getApplications } from "./application-actions";

beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    db.profile.findUnique.mockResolvedValue({ id: "profile-1" });
    db.jobApplication.findMany.mockResolvedValue([]);
});

describe("getApplicationDescriptions", () => {
    it("devuelve solo las descripciones del lote pedido, dentro del perfil de la sesión", async () => {
        db.jobApplication.findMany.mockResolvedValue([
            { id: "a", jobDescription: "Descripción A" },
            { id: "b", jobDescription: "Descripción B" },
        ]);

        expect(await getApplicationDescriptions(["a", "b", "a"])).toEqual({ a: "Descripción A", b: "Descripción B" });
        expect(db.jobApplication.findMany).toHaveBeenCalledWith({
            where: { profileId: "profile-1", id: { in: ["a", "b"] } },
            select: { id: true, jobDescription: true },
        });
    });

    it("no devuelve todo el historial de una vez: sin lote, o con uno inválido o demasiado grande, no consulta", async () => {
        const tooMany = Array.from({ length: DESCRIPTIONS_BATCH_SIZE + 1 }, (_, index) => `id-${index}`);
        for (const ids of [undefined, null, "a", [7], [{ not: "" }], tooMany]) {
            await expect(getApplicationDescriptions(ids as never)).rejects.toThrow("Invalid input");
        }
        expect(await getApplicationDescriptions([])).toEqual({});
        expect(db.jobApplication.findMany).not.toHaveBeenCalled();
    });

    it("sin sesión no devuelve nada", async () => {
        mocks.auth.mockResolvedValue(null);

        await expect(getApplicationDescriptions(["a"])).rejects.toThrow("Unauthorized");
        expect(db.jobApplication.findMany).not.toHaveBeenCalled();
    });
});

describe("getApplications", () => {
    it("la lista del panel tiene un tope explícito: el máximo de postulaciones por perfil", async () => {
        db.profile.findUnique.mockResolvedValue({ applications: [] });

        expect(await getApplications()).toEqual([]);
        expect(db.profile.findUnique.mock.calls[0][0].select.applications.take).toBe(LIMITS.applicationsPerProfile);
    });
});
