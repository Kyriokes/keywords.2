import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    profile: { findUnique: vi.fn() },
    jobApplication: { findMany: vi.fn(), findUnique: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), revalidatePath: vi.fn(), changeApplicationStatus: vi.fn() }));
const remember = vi.hoisted(() => ({ rememberDeletedApplications: vi.fn() }));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/ia/providerManager", () => ({ providerManager: { recordFeedback: vi.fn() } }));
vi.mock("@/lib/keywords/dictionary", () => ({ deleteOrphanKeywords: vi.fn(), keywordName: vi.fn() }));
vi.mock("@/lib/rateLimit", () => ({ isRateLimitedShared: vi.fn() }));
vi.mock("@/lib/applications/changeStatus", () => ({ changeApplicationStatus: mocks.changeApplicationStatus }));
vi.mock("@/lib/applications/create", () => ({ createApplicationFromWeb: vi.fn() }));
vi.mock("@/lib/ingest/remember", () => remember);

import { DESCRIPTIONS_BATCH_SIZE } from "@/lib/applications/descriptions";
import { LIMITS } from "@/lib/validation";
import { clearApplications, deleteApplication, getApplicationDescriptions, getApplications, updateApplicationStatus } from "./application-actions";

beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    db.profile.findUnique.mockResolvedValue({ id: "profile-1" });
    db.jobApplication.findMany.mockResolvedValue([]);
});

describe("updateApplicationStatus", () => {
    const revalidated = () => mocks.revalidatePath.mock.calls.map(([path]) => path).sort();

    it("al cambiar el estado actualiza el panel y la cola", async () => {
        mocks.changeApplicationStatus.mockResolvedValue({ ok: true, data: { id: "a", status: "INTERVIEW" } });

        await updateApplicationStatus("a", "INTERVIEW");

        expect(mocks.changeApplicationStatus).toHaveBeenCalledWith("profile-1", "a", "INTERVIEW");
        expect(revalidated()).toEqual(["/user/dashboard", "/user/queue"]);
    });

    it.each(["NOT_FOUND", "INVALID_TRANSITION", "CONFLICT"])("un %s también, porque la lista que veía el usuario estaba vieja", async (code) => {
        const refused = { ok: false, code, message: "Cambió mientras tanto" };
        mocks.changeApplicationStatus.mockResolvedValue(refused);

        expect(await updateApplicationStatus("a", "INTERVIEW")).toEqual(refused);
        expect(revalidated()).toEqual(["/user/dashboard", "/user/queue"]);
    });

    it("un pedido inválido no actualiza nada", async () => {
        mocks.changeApplicationStatus.mockResolvedValue({ ok: false, code: "INVALID_INPUT", message: "No es válido" });

        await updateApplicationStatus("a", "CUALQUIERA");
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });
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

describe("borrar postulaciones", () => {
    /** En qué orden se llamó cada cosa: la oferta se anota mientras la postulación todavía existe. */
    const order = (mock: { mock: { invocationCallOrder: number[] } }) => mock.mock.invocationCallOrder[0];

    it("al borrar una postulación deja anotada su oferta antes, para que la búsqueda no la vuelva a traer", async () => {
        const app = { id: "a", profileId: "profile-1", externalId: null, link: "https://jobs.lever.co/acme/7" };
        db.jobApplication.findUnique.mockResolvedValue(app);

        expect(await deleteApplication("a")).toEqual({ success: true });

        expect(remember.rememberDeletedApplications).toHaveBeenCalledWith("profile-1", [app]);
        expect(db.jobApplication.delete).toHaveBeenCalledWith({ where: { id: "a" } });
        expect(order(remember.rememberDeletedApplications)).toBeLessThan(order(db.jobApplication.delete));
    });

    it("una postulación de otro perfil no se anota ni se borra", async () => {
        db.jobApplication.findUnique.mockResolvedValue({ id: "a", profileId: "profile-2", externalId: "remotive:1", link: null });

        await expect(deleteApplication("a")).rejects.toThrow("Unauthorized");

        expect(remember.rememberDeletedApplications).not.toHaveBeenCalled();
        expect(db.jobApplication.delete).not.toHaveBeenCalled();
    });

    it("al vaciar el historial anota antes las ofertas de todas las postulaciones del perfil", async () => {
        expect(await clearApplications()).toEqual({ success: true });

        // Sin lista: el helper lee las del perfil, que todavía no se borraron
        expect(remember.rememberDeletedApplications).toHaveBeenCalledWith("profile-1");
        expect(db.jobApplication.deleteMany).toHaveBeenCalledWith({ where: { profileId: "profile-1" } });
        expect(order(remember.rememberDeletedApplications)).toBeLessThan(order(db.jobApplication.deleteMany));
    });

    it("sin sesión no anota ni borra nada", async () => {
        mocks.auth.mockResolvedValue(null);

        await expect(deleteApplication("a")).rejects.toThrow("Unauthorized");
        await expect(clearApplications()).rejects.toThrow("Unauthorized");

        expect(remember.rememberDeletedApplications).not.toHaveBeenCalled();
        expect(db.jobApplication.delete).not.toHaveBeenCalled();
        expect(db.jobApplication.deleteMany).not.toHaveBeenCalled();
    });
});
