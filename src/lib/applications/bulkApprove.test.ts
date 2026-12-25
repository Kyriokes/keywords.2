import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ jobApplication: { findMany: vi.fn(), updateMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { approveReadyByScore } from "./bulkApprove";

beforeEach(() => vi.clearAllMocks());

describe("approveReadyByScore", () => {
    it("aprueba solo las ofertas indicadas que siguen por aprobar, son del perfil y llegan al match, a nombre del usuario", async () => {
        db.jobApplication.updateMany.mockResolvedValue({ count: 2 });

        const approved = await approveReadyByScore("profile-1", 55, ["a", "b"]);

        expect(db.jobApplication.updateMany).toHaveBeenCalledWith({
            where: { id: { in: ["a", "b"] }, profileId: "profile-1", status: "READY", score: { gte: 55 } },
            data: { status: "APPROVED", appliedAt: null, approvedBy: "USER", linkMissedAt: null },
        });
        // No hay una lectura previa cuyo resultado pueda quedar viejo
        expect(db.jobApplication.findMany).not.toHaveBeenCalled();
        expect(approved).toBe(2);
    });

    it("devuelve las que de verdad aprobó, no las que se pidieron", async () => {
        // Una de las tres cambió de estado desde que el usuario abrió la cola
        db.jobApplication.updateMany.mockResolvedValue({ count: 2 });

        expect(await approveReadyByScore("profile-1", 50, ["a", "b", "c"])).toBe(2);
    });

    it("sin ofertas indicadas no escribe nada", async () => {
        expect(await approveReadyByScore("profile-1", 90, [])).toBe(0);
        expect(db.jobApplication.updateMany).not.toHaveBeenCalled();
    });
});
