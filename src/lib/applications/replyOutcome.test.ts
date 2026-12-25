import { describe, expect, it } from "vitest";
import { RECORDED_REPLIES, isAwaitingReply, replyTarget } from "./replyOutcome";
import { canTransition } from "./transitions";

const app = (status: string, ...steps: string[]) => ({ status, events: steps.map((step) => ({ type: "STATUS", status: step })) });

describe("replyTarget", () => {
    it("un rechazo la pasa a rechazada y una entrevista a entrevista", () => {
        for (const status of ["APPLIED", "INTERVIEW", "NO_RESPONSE"]) expect(replyTarget("REJECTION", app(status))).toBe("REJECTED");
        for (const status of ["APPLIED", "NO_RESPONSE"]) expect(replyTarget("INTERVIEW", app(status))).toBe("INTERVIEW");
    });

    it("no cambia si ya estaba en ese estado", () => {
        expect(replyTarget("INTERVIEW", app("INTERVIEW"))).toBeNull();
        expect(replyTarget("REJECTION", app("REJECTED"))).toBeNull();
    });

    it.each(["OFFER", "ACTION", "OTHER"] as const)("%s no cambia el estado de una abierta y reabre una sin respuesta", (reply) => {
        expect(replyTarget(reply, app("APPLIED", "APPLIED"))).toBeNull();
        expect(replyTarget(reply, app("INTERVIEW", "APPLIED", "INTERVIEW"))).toBeNull();
        expect(replyTarget(reply, app("NO_RESPONSE", "APPLIED", "NO_RESPONSE"))).toBe("APPLIED");
        expect(replyTarget(reply, app("NO_RESPONSE", "APPLIED", "INTERVIEW", "NO_RESPONSE"))).toBe("INTERVIEW");
        // Una entrevista marcada por error y corregida no cuenta
        expect(replyTarget(reply, app("NO_RESPONSE", "INTERVIEW", "APPLIED", "NO_RESPONSE"))).toBe("APPLIED");
    });

    it("todo lo que propone está permitido en la tabla de transiciones", () => {
        for (const status of ["APPLIED", "INTERVIEW", "NO_RESPONSE"]) {
            expect(isAwaitingReply(status)).toBe(true);
            for (const reply of RECORDED_REPLIES) {
                for (const steps of [["APPLIED"], ["APPLIED", "INTERVIEW"]]) {
                    const to = replyTarget(reply, app(status, ...steps));
                    if (to) expect(canTransition("USER", status, to), `${reply}: ${status} -> ${to}`).toBe(true);
                }
            }
        }
    });

    it("ni las que no se enviaron ni las rechazadas esperan respuesta", () => {
        for (const status of ["READY", "APPROVED", "NEEDS_USER", "SAVED", "SKIPPED", "REJECTED"]) expect(isAwaitingReply(status)).toBe(false);
    });
});
