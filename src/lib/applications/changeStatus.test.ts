import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({
    jobApplication: { findFirst: vi.fn(), updateMany: vi.fn() },
    applicationEvent: { create: vi.fn() },
    $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ default: db }));

const skip = vi.hoisted(() => ({ skipApplications: vi.fn() }));
vi.mock("./skip", () => skip);

import { changeApplicationStatus } from "./changeStatus";

const SENT_AT = new Date("2026-11-02T10:00:00.000Z");

const current = (status: string, appliedAt: Date | null = null) =>
    db.jobApplication.findFirst.mockResolvedValue({ id: "app-1", status, appliedAt, applyMode: "EXTERNAL_FORM", link: null, applyUrl: null });

beforeEach(() => {
    vi.clearAllMocks();
    db.jobApplication.updateMany.mockResolvedValue({ count: 1 });
    db.$transaction.mockImplementation(async (fn: (tx: typeof db) => Promise<unknown>) => fn(db));
    skip.skipApplications.mockResolvedValue({ skipped: ["app-1"], learned: [] });
});

describe("changeApplicationStatus", () => {
    it("'Ya la envié yo' deja la fecha de envío, para que aparezca entre las enviadas", async () => {
        current("NEEDS_USER");

        const result = await changeApplicationStatus("profile-1", "app-1", "APPLIED");

        expect(result).toEqual({ ok: true, data: { id: "app-1", status: "APPLIED" } });
        const { where, data } = db.jobApplication.updateMany.mock.calls[0][0];
        expect(where).toEqual({ id: "app-1", profileId: "profile-1", status: "NEEDS_USER" });
        expect(data.status).toBe("APPLIED");
        expect(data.appliedAt).toBeInstanceOf(Date);
    });

    it("no reescribe la fecha de una postulación que ya tenía fecha de envío", async () => {
        current("INTERVIEW", SENT_AT);

        await changeApplicationStatus("profile-1", "app-1", "APPLIED");

        expect(db.jobApplication.updateMany.mock.calls[0][0].data).toEqual({ status: "APPLIED" });
    });

    it.each(["APPLIED", "INTERVIEW", "REJECTED"])("una postulación %s no vuelve a aprobada ni a la cola", async (status) => {
        current(status, SENT_AT);

        for (const target of ["APPROVED", "READY"]) {
            const result = await changeApplicationStatus("profile-1", "app-1", target);
            expect(result).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
        }
        expect(db.jobApplication.updateMany).not.toHaveBeenCalled();
        expect(skip.skipApplications).not.toHaveBeenCalled();
    });

    it("una marcada enviada por error pasa a guardada sin perder la fecha de envío", async () => {
        current("APPLIED", SENT_AT);

        const result = await changeApplicationStatus("profile-1", "app-1", "SAVED");

        expect(result).toEqual({ ok: true, data: { id: "app-1", status: "SAVED" } });
        expect(db.jobApplication.updateMany.mock.calls[0][0].data).toEqual({ status: "SAVED" });
    });

    it.each(["SAVED", "SKIPPED"])("una %s que ya se había enviado no vuelve a la cola ni a aprobada", async (status) => {
        current(status, SENT_AT);

        for (const target of ["APPROVED", "READY"]) {
            const result = await changeApplicationStatus("profile-1", "app-1", target);
            expect(result).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
            if (!result.ok) expect(result.message).toContain("ya figura como enviada");
        }
        expect(db.jobApplication.updateMany).not.toHaveBeenCalled();
    });

    it("el rechazo de lo enviado ofrece pasarla a guardada en vez de borrarla", async () => {
        current("APPLIED", SENT_AT);

        const result = await changeApplicationStatus("profile-1", "app-1", "READY");

        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.message).toContain("Guardada");
            expect(result.message).not.toContain("borrala");
        }
    });

    it("una descartada no se aprueba directo: el rechazo no dice que se envió y explica el camino", async () => {
        current("SKIPPED");

        const result = await changeApplicationStatus("profile-1", "app-1", "APPROVED");

        expect(result).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
        if (!result.ok) {
            expect(result.message).not.toContain("envi");
            expect(result.message).toContain('Devolvela primero a la cola ("En cola") y después aprobala.');
        }
    });

    it("una guardada sin modo que se aprueba o vuelve a la cola recibe el modo según su dominio, en la misma escritura", async () => {
        db.jobApplication.findFirst.mockResolvedValue({
            id: "app-1", status: "SAVED", appliedAt: null, applyMode: null, link: "https://boards.greenhouse.io/acme/jobs/1", applyUrl: null,
        });
        await changeApplicationStatus("profile-1", "app-1", "APPROVED");
        expect(db.jobApplication.updateMany.mock.calls[0][0].data).toMatchObject({ status: "APPROVED", applyMode: "EXTERNAL_FORM" });

        db.jobApplication.findFirst.mockResolvedValue({
            id: "app-1", status: "SAVED", appliedAt: null, applyMode: null, link: "https://www.linkedin.com/jobs/view/1/", applyUrl: null,
        });
        await changeApplicationStatus("profile-1", "app-1", "READY");
        expect(db.jobApplication.updateMany.mock.calls[1][0].data).toMatchObject({ status: "READY", applyMode: "UNSUPPORTED" });
    });

    it("no toca el modo que ya tenía, ni lo pone al pasar a un estado fuera de la cola", async () => {
        db.jobApplication.findFirst.mockResolvedValue({
            id: "app-1", status: "SAVED", appliedAt: null, applyMode: "UNSUPPORTED", link: "https://boards.greenhouse.io/acme/jobs/1", applyUrl: null,
        });
        await changeApplicationStatus("profile-1", "app-1", "APPROVED");
        expect(db.jobApplication.updateMany.mock.calls[0][0].data).not.toHaveProperty("applyMode");

        db.jobApplication.findFirst.mockResolvedValue({
            id: "app-1", status: "SAVED", appliedAt: null, applyMode: null, link: "https://boards.greenhouse.io/acme/jobs/1", applyUrl: null,
        });
        await changeApplicationStatus("profile-1", "app-1", "APPLIED");
        expect(db.jobApplication.updateMany.mock.calls[1][0].data).not.toHaveProperty("applyMode");
    });

    it("aprobar desde la web anota que aprobó el usuario", async () => {
        current("READY");

        await changeApplicationStatus("profile-1", "app-1", "APPROVED");

        expect(db.jobApplication.updateMany.mock.calls[0][0].data).toEqual({ status: "APPROVED", appliedAt: null, approvedBy: "USER", linkMissedAt: null });
    });

    it("devolver una aprobada a la cola borra quién la aprobó", async () => {
        current("APPROVED");

        await changeApplicationStatus("profile-1", "app-1", "READY");

        expect(db.jobApplication.updateMany.mock.calls[0][0].data).toEqual({ status: "READY", appliedAt: null, approvedBy: null, linkMissedAt: null });
    });

    it("sacar una oferta de descartadas limpia el motivo y el detalle del descarte", async () => {
        current("SKIPPED");

        await changeApplicationStatus("profile-1", "app-1", "READY");

        expect(db.jobApplication.updateMany.mock.calls[0][0].data).toMatchObject({ status: "READY", skipReason: null, skipDetail: null });
    });

    it("descartar pasa por el mismo descarte que la cola, validando contra el estado que tenía", async () => {
        current("SAVED");

        const result = await changeApplicationStatus("profile-1", "app-1", "SKIPPED");

        expect(skip.skipApplications).toHaveBeenCalledWith("profile-1", [{ id: "app-1" }], ["SAVED"]);
        expect(db.jobApplication.updateMany).not.toHaveBeenCalled();
        expect(result).toEqual({ ok: true, data: { id: "app-1", status: "SKIPPED" } });
    });

    it("si el estado cambió entre la lectura y la escritura, no pisa nada y avisa", async () => {
        current("NEEDS_USER");
        db.jobApplication.updateMany.mockResolvedValue({ count: 0 });
        expect(await changeApplicationStatus("profile-1", "app-1", "APPROVED")).toMatchObject({ ok: false, code: "CONFLICT" });

        skip.skipApplications.mockResolvedValue({ skipped: [], learned: [] });
        expect(await changeApplicationStatus("profile-1", "app-1", "SKIPPED")).toMatchObject({ ok: false, code: "CONFLICT" });
    });

    it("pedir el estado que ya tiene no escribe nada", async () => {
        current("APPLIED", SENT_AT);

        const result = await changeApplicationStatus("profile-1", "app-1", "APPLIED");

        expect(result).toEqual({ ok: true, data: { id: "app-1", status: "APPLIED" } });
        expect(db.jobApplication.updateMany).not.toHaveBeenCalled();
    });

    it("busca la postulación dentro del perfil y no toca la de otro", async () => {
        db.jobApplication.findFirst.mockResolvedValue(null);

        const result = await changeApplicationStatus("profile-1", "app-de-otro", "APPLIED");

        expect(db.jobApplication.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "app-de-otro", profileId: "profile-1" } }));
        expect(result).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect(db.jobApplication.updateMany).not.toHaveBeenCalled();
    });

    it("rechaza un id o un estado que no son válidos sin consultar la base", async () => {
        expect(await changeApplicationStatus("profile-1", "app-1", "CUALQUIERA")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(await changeApplicationStatus("profile-1", { not: "app-1" }, "APPLIED")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(db.jobApplication.findFirst).not.toHaveBeenCalled();
    });

    it.each([
        ["APPROVED", "APPLIED"],
        ["APPLIED", "INTERVIEW"],
        ["INTERVIEW", "REJECTED"],
        ["INTERVIEW", "APPLIED"],
    ])("de %s a %s anota el paso en el historial", async (from, to) => {
        current(from, from === "APPROVED" ? null : SENT_AT);

        await changeApplicationStatus("profile-1", "app-1", to);

        expect(db.applicationEvent.create).toHaveBeenCalledTimes(1);
        expect(db.applicationEvent.create.mock.calls[0][0].data).toMatchObject({ applicationId: "app-1", type: "STATUS", status: to, actor: "USER" });
    });

    it("el estado y el historial se escriben en la misma transacción: si falla el registro, no cambia el estado", async () => {
        current("APPLIED", SENT_AT);
        // Cliente propio de la transacción: lo que se escriba por fuera de él no se deshace
        const tx = {
            jobApplication: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
            applicationEvent: { create: vi.fn().mockRejectedValue(new Error("sin base")) },
        };
        let rolledBack = false;
        db.$transaction.mockImplementation(async (fn: (client: typeof tx) => Promise<unknown>) =>
            fn(tx).catch((error: unknown) => {
                rolledBack = true;
                throw error;
            })
        );

        await expect(changeApplicationStatus("profile-1", "app-1", "INTERVIEW")).rejects.toThrow("sin base");

        expect(rolledBack).toBe(true);
        expect(tx.jobApplication.updateMany).toHaveBeenCalled();
        expect(db.jobApplication.updateMany).not.toHaveBeenCalled();
    });

    it("si el estado cambió mientras tanto, no anota nada", async () => {
        current("APPLIED", SENT_AT);
        db.jobApplication.updateMany.mockResolvedValue({ count: 0 });

        await changeApplicationStatus("profile-1", "app-1", "INTERVIEW");

        expect(db.applicationEvent.create).not.toHaveBeenCalled();
    });
});
