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
