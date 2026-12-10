import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
    jobApplication: { count: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    position: { findFirst: vi.fn() },
    cV: { findFirst: vi.fn() },
    cVKeyword: { findMany: vi.fn() },
    keyword: { findMany: vi.fn() },
}));
const detectKeywords = vi.hoisted(() => vi.fn());
const resolveTerms = vi.hoisted(() => vi.fn());
// El candado por perfil corre la función con una transacción: acá, con la misma base simulada
const withProfileLock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/profileLock", () => ({ withProfileLock }));
const hasStorageFor = vi.hoisted(() => vi.fn());
vi.mock("@/lib/storageQuota", async (original) => ({ ...(await original<object>()), hasStorageFor }));
vi.mock("@/lib/keywords/dictionary", () => ({
    detectKeywords,
    resolveTerms,
}));

// Categoría de cada keyword en la base: las demás son lenguajes
const CATEGORIES: Record<string, string> = { comunicacion: "OTRA" };
vi.mock("@/lib/positions/dictionary", () => ({
    classifyJobTitle: async () => ({ roleId: "role-fs", roleName: "Full Stack Developer", seniority: null, core: "full stack" }),
}));

import { createApplicationForProfile } from "./create";

const base = { jobTitle: "Full Stack Developer", jobDescription: "React y Node", detectedWords: [] };

beforeEach(() => {
    vi.clearAllMocks();
    db.jobApplication.count.mockResolvedValue(0);
    db.jobApplication.findFirst.mockResolvedValue(null);
    db.position.findFirst.mockResolvedValue(null);
    db.cV.findFirst.mockResolvedValue({ id: "cv-1" });
    db.cVKeyword.findMany.mockResolvedValue([{ keywordId: "react" }]);
    db.keyword.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => ({ id, category: CATEGORIES[id] ?? "LENGUAJE" }))
    );
    detectKeywords.mockResolvedValue([{ id: "react" }, { id: "node" }]);
    resolveTerms.mockResolvedValue([]);
    withProfileLock.mockImplementation(async (_profileId: string, fn: (tx: typeof db) => unknown) => fn(db));
    hasStorageFor.mockResolvedValue(true);
    db.jobApplication.create.mockImplementation(async ({ data }) => ({ id: "app-1", ...data }));
});

describe("createApplicationForProfile", () => {
    it("calcula el match con el CV activo cuando no viene de afuera", async () => {
        await createApplicationForProfile("profile-1", base);

        expect(db.jobApplication.create.mock.calls[0][0].data.score).toBe(50);
    });

    it("el match no cuenta las habilidades blandas de la oferta", async () => {
        detectKeywords.mockResolvedValue([{ id: "react" }, { id: "node" }, { id: "comunicacion" }]);

        await createApplicationForProfile("profile-1", base);

        // React de React y Node; "Comunicación" no suma al total
        expect(db.jobApplication.create.mock.calls[0][0].data.score).toBe(50);
    });

    it("con el match ya calculado (la búsqueda lo trae) no vuelve a leer las keywords del CV", async () => {
        await createApplicationForProfile("profile-1", { ...base, score: 80 });

        expect(db.cVKeyword.findMany).not.toHaveBeenCalled();
        expect(db.jobApplication.create.mock.calls[0][0].data.score).toBe(80);
    });

    it("anota quién aprobó una oferta que entra aprobada", async () => {
        await createApplicationForProfile("profile-1", { ...base, status: "APPROVED" }, { approvedBy: "AUTO" });

        expect(db.jobApplication.create.mock.calls[0][0].data.approvedBy).toBe("AUTO");
    });

    it("no anota quién aprobó si la oferta no entra aprobada", async () => {
        await createApplicationForProfile("profile-1", { ...base, status: "READY" }, { approvedBy: "AUTO" });

        expect(db.jobApplication.create.mock.calls[0][0].data.approvedBy).toBeNull();
    });

    it("hace los controles previos en paralelo, no uno detrás de otro", async () => {
        const started: string[] = [];
        let releaseCount!: () => void;
        // Solo el control previo queda esperando; el conteo dentro del candado responde normal
        db.jobApplication.count.mockImplementationOnce(() => {
            started.push("count");
            return new Promise((resolve) => (releaseCount = () => resolve(0)));
        });
        db.cV.findFirst.mockImplementation(async () => {
            started.push("cv");
            return { id: "cv-1" };
        });

        const pending = createApplicationForProfile("profile-1", { ...base, link: "https://acme.com/1", positionTitle: "Full Stack Developer" });
        await new Promise((resolve) => setTimeout(resolve, 0));

        // El CV se pidió sin esperar a que terminara el conteo
        expect(started).toEqual(["count", "cv"]);
        releaseCount();
        await expect(pending).resolves.toMatchObject({ ok: true });
    });

    it("respeta el máximo de postulaciones y los links repetidos", async () => {
        db.jobApplication.count.mockResolvedValue(5_000);
        await expect(createApplicationForProfile("profile-1", base)).resolves.toMatchObject({ ok: false, code: "LIMIT_REACHED" });

        db.jobApplication.count.mockResolvedValue(0);
        db.jobApplication.findFirst.mockResolvedValue({ id: "old" });
        await expect(createApplicationForProfile("profile-1", { ...base, link: "https://acme.com/1" })).resolves.toMatchObject({
            ok: false,
            code: "DUPLICATE_LINK",
        });
        expect(db.jobApplication.create).not.toHaveBeenCalled();
    });

    it("las keywords nuevas se crean a nombre del perfil, para que valga su tope diario", async () => {
        await createApplicationForProfile("profile-1", { ...base, detectedWords: ["Zig"] });

        expect(resolveTerms).toHaveBeenCalledWith(["Zig"], { createdByProfileId: "profile-1" });
    });

    it("crea dentro del candado del perfil, con la transacción que recibe", async () => {
        const tx = {
            jobApplication: {
                count: vi.fn().mockResolvedValue(0),
                findFirst: vi.fn().mockResolvedValue(null),
                create: vi.fn().mockResolvedValue({ id: "app-tx" }),
            },
        };
        withProfileLock.mockImplementation(async (_profileId: string, fn: (client: typeof tx) => unknown) => fn(tx));

        const result = await createApplicationForProfile("profile-1", { ...base, link: "https://acme.com/1" });

        expect(result).toMatchObject({ ok: true, data: { application: { id: "app-tx" } } });
        expect(withProfileLock).toHaveBeenCalledWith("profile-1", expect.any(Function));
        expect(tx.jobApplication.count).toHaveBeenCalledWith({ where: { profileId: "profile-1" } });
        expect(tx.jobApplication.findFirst).toHaveBeenCalledTimes(1);
        expect(tx.jobApplication.create).toHaveBeenCalledTimes(1);
        expect(db.jobApplication.create).not.toHaveBeenCalled();
    });

    it("si otro pedido llenó el cupo mientras tanto, el control dentro del candado lo frena", async () => {
        // El control previo ve lugar; cuando le toca el candado, ya no queda
        db.jobApplication.count.mockResolvedValueOnce(4_999).mockResolvedValueOnce(5_000);

        await expect(createApplicationForProfile("profile-1", base)).resolves.toMatchObject({ ok: false, code: "LIMIT_REACHED" });
        expect(db.jobApplication.create).not.toHaveBeenCalled();
    });

    it("no crea la oferta si la cuenta llegó al máximo de espacio", async () => {
        hasStorageFor.mockResolvedValue(false);

        await expect(createApplicationForProfile("profile-1", { ...base, notes: "ñ" })).resolves.toMatchObject({ ok: false, code: "STORAGE_FULL" });
        // La descripción y las notas, en bytes UTF-8
        expect(hasStorageFor).toHaveBeenCalledWith(db, "profile-1", "React y Node".length + 2);
        expect(db.jobApplication.create).not.toHaveBeenCalled();
    });

    it("si otro pedido guardó el mismo link mientras tanto, no lo duplica", async () => {
        db.jobApplication.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "gemela" });

        await expect(createApplicationForProfile("profile-1", { ...base, link: "https://acme.com/1" })).resolves.toMatchObject({
            ok: false,
            code: "DUPLICATE_LINK",
        });
        expect(db.jobApplication.create).not.toHaveBeenCalled();
    });
});
