import { describe, expect, it } from "vitest";
import { approvalNote } from "./status";

describe("approvalNote", () => {
    it("avisa cuando una oferta aprobada no la aprobó el usuario", () => {
        expect(approvalNote("APPROVED", "AGENT")).toBe("Aprobada por el agente");
        expect(approvalNote("APPROVED", "AUTO")).toBe("Aprobada automáticamente");
    });

    it("no dice nada si la aprobó el usuario o no quedó anotado quién", () => {
        expect(approvalNote("APPROVED", "USER")).toBeNull();
        expect(approvalNote("APPROVED", null)).toBeNull();
        expect(approvalNote("APPROVED", "OTRO")).toBeNull();
    });

    it("solo habla de ofertas que están aprobadas", () => {
        for (const status of ["READY", "NEEDS_USER", "APPLIED", "SKIPPED"]) {
            expect(approvalNote(status, "AGENT"), status).toBeNull();
        }
    });
});
