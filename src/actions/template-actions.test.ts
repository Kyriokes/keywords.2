import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({
    profile: { findUnique: vi.fn() },
    answerTemplate: {
        findMany: vi.fn(),
        create: vi.fn(),
        updateMany: vi.fn(),
        deleteMany: vi.fn(),
        findUniqueOrThrow: vi.fn(),
    },
    applicationAnswer: { groupBy: vi.fn() },
    coverLetter: { updateMany: vi.fn(), deleteMany: vi.fn(), count: vi.fn(), create: vi.fn() },
    mediaAsset: { deleteMany: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), revalidatePath: vi.fn() }));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { LIMITS } from "@/lib/validation";
import {
    deleteAnswerTemplate,
    deleteCoverLetterTemplate,
    deleteMediaAsset,
    saveAnswerTemplate,
    saveCoverLetterTemplate,
} from "./template-actions";

/** Lo que puede llegar en lugar de un id: el tipo de TypeScript no se comprueba cuando el pedido llega al servidor. */
const NOT_AN_ID = [undefined, null, "", 7, { not: "" }, ["t1"], "x".repeat(65)];

const saved = { id: "t1", question: "Preaviso", answer: "Dos semanas", tags: [], language: null, mode: "VERBATIM", origin: "USER" };

beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    db.profile.findUnique.mockResolvedValue({ id: "profile-1" });
    db.$transaction.mockImplementation(async (fn: (tx: typeof db) => Promise<unknown>) => fn(db));
    db.answerTemplate.findMany.mockResolvedValue([]);
    db.answerTemplate.create.mockResolvedValue(saved);
    db.answerTemplate.updateMany.mockResolvedValue({ count: 1 });
    db.answerTemplate.findUniqueOrThrow.mockResolvedValue(saved);
    db.applicationAnswer.groupBy.mockResolvedValue([]);
});

describe("saveAnswerTemplate", () => {
    it("lo que se crea en la app queda como del usuario", async () => {
        const result = await saveAnswerTemplate({ question: " Preaviso ", answer: "Dos semanas" });

        expect(result).toMatchObject({ ok: true, data: { id: "t1", origin: "USER", usedCount: 0 } });
        expect(db.answerTemplate.create.mock.calls[0][0].data).toMatchObject({ profileId: "profile-1", question: "Preaviso", origin: "USER" });
        // Se lee y se crea con el candado del perfil tomado
        const lock = db.$executeRaw.mock.invocationCallOrder[0];
        expect(lock).toBeLessThan(db.answerTemplate.findMany.mock.invocationCallOrder[0]);
        expect(lock).toBeLessThan(db.answerTemplate.create.mock.invocationCallOrder[0]);
    });

    it("no crea una pregunta que ya está cargada, aunque cambien las mayúsculas o los espacios", async () => {
        db.answerTemplate.findMany.mockResolvedValue([{ id: "t0", question: "Pretensión Salarial" }]);

        const result = await saveAnswerTemplate({ question: "  pretensión salarial ", answer: "USD 4000" });

        expect(result).toMatchObject({ ok: false, code: "DUPLICATE" });
        expect(db.answerTemplate.create).not.toHaveBeenCalled();
    });

    it("respeta el máximo de respuestas tipo", async () => {
        db.answerTemplate.findMany.mockResolvedValue(
            Array.from({ length: LIMITS.answerTemplates }, (_, index) => ({ id: `t${index}`, question: `Pregunta ${index}` }))
        );

        expect(await saveAnswerTemplate({ question: "Preaviso", answer: "Dos semanas" })).toMatchObject({ ok: false, code: "LIMIT_REACHED" });
        expect(db.answerTemplate.create).not.toHaveBeenCalled();
    });

    it("editar en la app una respuesta que guardó el agente la deja como del usuario", async () => {
        db.answerTemplate.findMany.mockResolvedValue([{ id: "t1", question: "Preaviso" }]);

        const result = await saveAnswerTemplate({ id: "t1", question: "Preaviso", answer: "Un mes", tags: ["notice"] });

        expect(result).toMatchObject({ ok: true, data: { id: "t1", origin: "USER" } });
        const update = db.answerTemplate.updateMany.mock.calls[0][0];
        expect(update.where).toEqual({ id: "t1", profileId: "profile-1" });
        expect(update.data).toMatchObject({ answer: "Un mes", tags: ["notice"], origin: "USER" });
    });

    it("no deja cambiarle la pregunta a una respuesta por otra que ya existe", async () => {
        db.answerTemplate.findMany.mockResolvedValue([
            { id: "t1", question: "Preaviso" },
            { id: "t2", question: "Sueldo" },
        ]);

        const result = await saveAnswerTemplate({ id: "t1", question: "sueldo", answer: "USD 4000" });

        expect(result).toMatchObject({ ok: false, code: "DUPLICATE" });
        expect(db.answerTemplate.updateMany).not.toHaveBeenCalled();
    });

    it("una pregunta que ya estaba repetida se puede seguir editando sin cambiarle la pregunta", async () => {
        db.answerTemplate.findMany.mockResolvedValue([
            { id: "t1", question: "Sueldo" },
            { id: "t2", question: "sueldo" },
        ]);

        expect(await saveAnswerTemplate({ id: "t1", question: "Sueldo", answer: "USD 4500" })).toMatchObject({ ok: true });
        expect(db.answerTemplate.updateMany).toHaveBeenCalledTimes(1);
    });

    it("editar una respuesta que no es del perfil no escribe nada", async () => {
        db.answerTemplate.findMany.mockResolvedValue([{ id: "t2", question: "Sueldo" }]);

        expect(await saveAnswerTemplate({ id: "de-otro", question: "Preaviso", answer: "x" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect(db.answerTemplate.findMany.mock.calls[0][0].where).toEqual({ profileId: "profile-1" });
        expect(db.answerTemplate.updateMany).not.toHaveBeenCalled();
    });
});

describe("ids que manda el navegador", () => {
    it("guardar con un id que no es un texto corto no llega a la base", async () => {
        for (const id of [7, { not: "" }, ["t1"], "x".repeat(65)]) {
            expect(await saveAnswerTemplate({ id: id as never, question: "x", answer: "y" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
            expect(await saveCoverLetterTemplate({ id: id as never, name: "x", text: "y" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(db.$transaction).not.toHaveBeenCalled();
        expect(db.answerTemplate.updateMany).not.toHaveBeenCalled();
        expect(db.coverLetter.updateMany).not.toHaveBeenCalled();
    });

    const deletions = [
        { name: "una respuesta tipo", run: deleteAnswerTemplate, deleteMany: db.answerTemplate.deleteMany, where: { id: "t1", profileId: "profile-1" } },
        { name: "una carta modelo", run: deleteCoverLetterTemplate, deleteMany: db.coverLetter.deleteMany, where: { id: "t1", profileId: "profile-1", applicationId: null } },
        { name: "un video", run: deleteMediaAsset, deleteMany: db.mediaAsset.deleteMany, where: { id: "t1", profileId: "profile-1" } },
    ];

    it.each(deletions)("borrar $name sin un id válido no borra nada", async ({ run, deleteMany }) => {
        for (const id of NOT_AN_ID) {
            await expect(run(id as never)).rejects.toThrow("Invalid input");
        }
        expect(deleteMany).not.toHaveBeenCalled();
    });

    it.each(deletions)("borrar $name con su id borra solo esa fila del perfil", async ({ run, deleteMany, where }) => {
        await run("t1");

        expect(deleteMany).toHaveBeenCalledWith({ where });
    });
});
