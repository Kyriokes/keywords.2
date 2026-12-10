import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({
    profile: { findUnique: vi.fn() },
    cV: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), revalidatePath: vi.fn() }));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/keywords/dictionary", () => ({ detectKeywords: vi.fn(), keywordName: vi.fn(), lookupTerms: vi.fn() }));

import { deleteCV, setPrimaryCV, updateCvFile } from "./cv-actions";

/** Lo que puede llegar en lugar de un id: el tipo de TypeScript no se comprueba cuando el pedido llega al servidor. */
const NOT_AN_ID = [undefined, null, "", 7, { not: "" }, ["cv-1"], "x".repeat(65)];

beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    db.profile.findUnique.mockResolvedValue({ id: "profile-1" });
    db.$transaction.mockImplementation(async (fn: (tx: typeof db) => Promise<unknown>) => fn(db));
    db.cV.updateMany.mockResolvedValue({ count: 1 });
    db.cV.deleteMany.mockResolvedValue({ count: 1 });
});

describe("ids que manda el navegador", () => {
    it("updateCvFile rechaza un id que no es un texto corto, sin tocar la base", async () => {
        for (const id of NOT_AN_ID) {
            const result = await updateCvFile(id as never, { language: "es", fileUrl: "", filePath: "C:\\cv.pdf" });
            expect(result).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(db.cV.updateMany).not.toHaveBeenCalled();
    });

    it("elegir o borrar un CV sin un id válido no escribe nada", async () => {
        for (const id of NOT_AN_ID) {
            await expect(setPrimaryCV(id as never)).rejects.toThrow("Invalid input");
            await expect(deleteCV(id as never)).rejects.toThrow("Invalid input");
        }
        expect(db.$transaction).not.toHaveBeenCalled();
        expect(db.cV.update).not.toHaveBeenCalled();
        expect(db.cV.updateMany).not.toHaveBeenCalled();
        expect(db.cV.delete).not.toHaveBeenCalled();
        expect(db.cV.deleteMany).not.toHaveBeenCalled();
    });
});

describe("setPrimaryCV", () => {
    it("con el candado del perfil marca el elegido y desmarca todos los demás, no solo el que figuraba como activo", async () => {
        expect(await setPrimaryCV("cv-2")).toEqual({ success: true });

        expect(db.cV.updateMany.mock.calls.map((call) => call[0])).toEqual([
            { where: { id: "cv-2", profileId: "profile-1" }, data: { isPrimary: true } },
            { where: { profileId: "profile-1", id: { not: "cv-2" } }, data: { isPrimary: false } },
        ]);
        // Dos elecciones simultáneas esperan una a la otra: la segunda ve lo que dejó la primera
        expect(db.$transaction).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(db.cV.updateMany.mock.invocationCallOrder[0]);
    });

    it("un CV que no es del perfil no cambia cuál es el activo", async () => {
        db.cV.updateMany.mockResolvedValue({ count: 0 });

        await expect(setPrimaryCV("cv-de-otro")).rejects.toThrow("CV not found or unauthorized");
        expect(db.cV.updateMany).toHaveBeenCalledTimes(1);
    });
});

describe("deleteCV", () => {
    it("borra con el candado del perfil y, si era el activo, pasa a serlo el más reciente", async () => {
        db.cV.findFirst.mockResolvedValueOnce({ isPrimary: true }).mockResolvedValueOnce({ id: "cv-3" });

        expect(await deleteCV("cv-1")).toEqual({ success: true });

        expect(db.cV.findFirst.mock.calls[0][0].where).toEqual({ id: "cv-1", profileId: "profile-1" });
        expect(db.cV.deleteMany).toHaveBeenCalledWith({ where: { id: "cv-1", profileId: "profile-1" } });
        expect(db.cV.findFirst.mock.calls[1][0]).toMatchObject({ where: { profileId: "profile-1" }, orderBy: { uploadDate: "desc" } });
        expect(db.cV.updateMany).toHaveBeenCalledWith({ where: { id: "cv-3", profileId: "profile-1" }, data: { isPrimary: true } });
        expect(db.$transaction).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(db.cV.findFirst.mock.invocationCallOrder[0]);
    });

    it("si el borrado no era el activo, no toca cuál lo es", async () => {
        db.cV.findFirst.mockResolvedValueOnce({ isPrimary: false });

        await deleteCV("cv-1");

        expect(db.cV.deleteMany).toHaveBeenCalledTimes(1);
        expect(db.cV.updateMany).not.toHaveBeenCalled();
    });

    it("no borra un CV que no es del perfil", async () => {
        db.cV.findFirst.mockResolvedValue(null);

        await expect(deleteCV("cv-de-otro")).rejects.toThrow("CV not found or unauthorized");
        expect(db.cV.deleteMany).not.toHaveBeenCalled();
    });
});
