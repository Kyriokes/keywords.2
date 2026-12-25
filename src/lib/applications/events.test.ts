import { describe, expect, it, vi } from "vitest";

import type { Prisma } from "@prisma/client";
import { reachedInterview, recordStatusEvent } from "./events";

const fakeTx = () => {
    const create = vi.fn();
    return { create, tx: { applicationEvent: { create } } as unknown as Prisma.TransactionClient };
};

/** Historial en orden cronológico, como lo devuelve la base. */
const history = (status: string, ...steps: string[]) => ({ status, events: steps.map((step) => ({ type: "STATUS", status: step })) });

describe("recordStatusEvent", () => {
    it.each(["APPLIED", "INTERVIEW", "REJECTED", "NO_RESPONSE"] as const)("anota el paso a %s con quién lo hizo", async (to) => {
        const { create, tx } = fakeTx();

        await recordStatusEvent(tx, "app-1", to, "USER");

        expect(create).toHaveBeenCalledWith({
            data: { applicationId: "app-1", type: "STATUS", status: to, actor: "USER", approximate: false, occurredAt: undefined },
        });
    });

    it("guarda la fecha que le pasan y si es aproximada", async () => {
        const { create, tx } = fakeTx();
        const at = new Date("2026-11-02T10:00:00.000Z");

        await recordStatusEvent(tx, "app-1", "INTERVIEW", "AGENT", at, { approximate: true });

        expect(create.mock.calls[0][0].data).toMatchObject({ actor: "AGENT", occurredAt: at, approximate: true });
    });

    it.each(["READY", "APPROVED", "NEEDS_USER", "SAVED", "SKIPPED"] as const)("no anota el paso a %s", async (to) => {
        const { create, tx } = fakeTx();

        await recordStatusEvent(tx, "app-1", to, "USER");

        expect(create).not.toHaveBeenCalled();
    });
});

describe("reachedInterview", () => {
    it("la que dejó de responder después de la entrevista sigue contando, también si después la rechazan", () => {
        expect(reachedInterview(history("NO_RESPONSE", "APPLIED", "INTERVIEW", "NO_RESPONSE"))).toBe(true);
        expect(reachedInterview(history("REJECTED", "APPLIED", "INTERVIEW", "NO_RESPONSE", "REJECTED"))).toBe(true);
        expect(reachedInterview(history("NO_RESPONSE", "APPLIED", "NO_RESPONSE"))).toBe(false);
    });

    it("una entrevista que terminó en rechazo sigue contando", () => {
        expect(reachedInterview(history("REJECTED", "APPLIED", "INTERVIEW", "REJECTED"))).toBe(true);
    });

    it("una entrevista marcada por error y corregida a enviada no cuenta", () => {
        expect(reachedInterview(history("APPLIED", "APPLIED", "INTERVIEW", "APPLIED"))).toBe(false);
        // Ni aunque después llegue un rechazo
        expect(reachedInterview(history("REJECTED", "APPLIED", "INTERVIEW", "APPLIED", "REJECTED"))).toBe(false);
    });

    it("vuelve a contar si después de la corrección hay otra entrevista", () => {
        expect(reachedInterview(history("REJECTED", "INTERVIEW", "APPLIED", "INTERVIEW", "REJECTED"))).toBe(true);
    });

    it("la que está en entrevista cuenta aunque no tenga historial", () => {
        expect(reachedInterview(history("INTERVIEW"))).toBe(true);
    });

    it("sin entrevista en el historial no cuenta", () => {
        expect(reachedInterview(history("REJECTED", "APPLIED", "REJECTED"))).toBe(false);
        expect(reachedInterview(history("APPLIED"))).toBe(false);
    });

    it("solo mira los eventos de estado", () => {
        const events = [{ type: "STATUS", status: "INTERVIEW" }, { type: "REPLY", status: "APPLIED" }];
        expect(reachedInterview({ status: "REJECTED", events })).toBe(true);
    });
});
