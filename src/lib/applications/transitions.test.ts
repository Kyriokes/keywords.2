import { describe, expect, it } from "vitest";
import { APPLICATION_STATUSES, type ApplicationStatusValue } from "@/lib/validation";
import { AWAITING_REPLY_STATUSES, RECORDED_REPLIES, replyTarget } from "./replyOutcome";
import { AGENT_REPLY_TRANSITIONS, allowedSources, allowedTargets, canTransition, canUserTransition, transitionPatch } from "./transitions";

const NOW = new Date("2026-12-10T15:00:00.000Z");
const SENT_AT = new Date("2026-11-02T10:00:00.000Z");

type Row = { status: ApplicationStatusValue; appliedAt: Date | null };

/**
 * Todos los estados a los que el usuario puede llegar desde `from`, en uno o más pasos, siguiendo también la
 * fecha de envío que escribe cada cambio (la que decide si algo ya enviado puede volver a la cola).
 */
function reachableByUser(from: Row): Set<ApplicationStatusValue> {
    const seen = new Set<string>();
    const reached = new Set<ApplicationStatusValue>();
    const pending = [from];
    while (pending.length) {
        const row = pending.pop()!;
        for (const to of APPLICATION_STATUSES) {
            if (!canUserTransition(row, to)) continue;
            const patch = transitionPatch(row, to, { now: NOW });
            const next: Row = { status: to, appliedAt: patch.appliedAt === undefined ? row.appliedAt : patch.appliedAt };
            const key = `${next.status}:${next.appliedAt ? "enviada" : "sin-enviar"}`;
            if (seen.has(key)) continue;
            seen.add(key);
            reached.add(to);
            pending.push(next);
        }
    }
    return reached;
}

describe("transiciones del usuario", () => {
    it("permite lo que ofrecen los botones de la cola", () => {
        const queueButtons: [ApplicationStatusValue, ApplicationStatusValue][] = [
            ["READY", "APPROVED"],
            ["READY", "SKIPPED"],
            ["APPROVED", "READY"],
            ["APPROVED", "SKIPPED"],
            ["NEEDS_USER", "APPLIED"],
            ["NEEDS_USER", "APPROVED"],
            ["NEEDS_USER", "SKIPPED"],
            ["APPLIED", "INTERVIEW"],
            ["APPLIED", "REJECTED"],
            ["INTERVIEW", "REJECTED"],
            ["INTERVIEW", "NO_RESPONSE"],
        ];
        for (const [from, to] of queueButtons) expect(canTransition("USER", from, to), `${from} -> ${to}`).toBe(true);
    });

    it("permite las correcciones del historial", () => {
        const corrections: [ApplicationStatusValue, ApplicationStatusValue][] = [
            ["INTERVIEW", "APPLIED"],
            ["REJECTED", "APPLIED"],
            ["REJECTED", "INTERVIEW"],
            // La que no respondió nunca, y por si al final responde
            ["APPLIED", "NO_RESPONSE"],
            ["INTERVIEW", "NO_RESPONSE"],
            ["NO_RESPONSE", "APPLIED"],
            ["NO_RESPONSE", "INTERVIEW"],
            ["NO_RESPONSE", "REJECTED"],
            ["SAVED", "APPLIED"],
            ["SAVED", "APPROVED"],
            // Las manuales las envía el usuario: las marca enviadas desde el historial
            ["READY", "APPLIED"],
            ["APPROVED", "APPLIED"],
            ["SKIPPED", "READY"],
        ];
        for (const [from, to] of corrections) expect(canTransition("USER", from, to), `${from} -> ${to}`).toBe(true);
    });

    it("lo que ya se envió no vuelve a la cola ni a las aprobadas, ni directo ni dando un rodeo", () => {
        for (const sent of ["APPLIED", "INTERVIEW", "REJECTED", "NO_RESPONSE"] as const) {
            expect(canTransition("USER", sent, "READY"), `${sent} -> READY`).toBe(false);
            expect(canTransition("USER", sent, "APPROVED"), `${sent} -> APPROVED`).toBe(false);
            // También las enviadas viejas, que quedaron sin fecha de envío
            for (const appliedAt of [SENT_AT, null]) {
                const reachable = reachableByUser({ status: sent, appliedAt });
                for (const queued of ["READY", "APPROVED", "NEEDS_USER"] as const) {
                    expect(reachable.has(queued), `${sent} (${appliedAt ? "con" : "sin"} fecha) ... -> ${queued}`).toBe(false);
                }
            }
        }
    });

    it("una marcada enviada por error vuelve a guardada sin perder nada, pero no a la cola", () => {
        expect(canTransition("USER", "APPLIED", "SAVED")).toBe(true);
        const saved = { status: "SAVED", appliedAt: SENT_AT };
        expect(canUserTransition(saved, "READY")).toBe(false);
        expect(canUserTransition(saved, "APPROVED")).toBe(false);
        expect(canUserTransition(saved, "APPLIED")).toBe(true);
        expect(canUserTransition({ status: "SKIPPED", appliedAt: SENT_AT }, "READY")).toBe(false);
        // Una guardada que nunca se envió sí vuelve a la cola
        expect(canUserTransition({ status: "SAVED", appliedAt: null }, "READY")).toBe(true);
    });

    it("quedarse en el mismo estado no es una transición, y un estado desconocido no tiene salida", () => {
        for (const status of APPLICATION_STATUSES) expect(canTransition("USER", status, status), status).toBe(false);
        expect(canTransition("USER", "CUALQUIERA", "APPLIED")).toBe(false);
        expect(allowedTargets("USER", "CUALQUIERA")).toEqual([]);
    });

    it("dice desde qué estados se llega a uno", () => {
        expect(allowedSources("USER", "SKIPPED").sort()).toEqual(["APPROVED", "NEEDS_USER", "READY", "SAVED"]);
        expect(allowedSources("USER", "INTERVIEW").sort()).toEqual(["APPLIED", "NO_RESPONSE", "REJECTED"]);
        expect(allowedSources("USER", "NO_RESPONSE").sort()).toEqual(["APPLIED", "INTERVIEW"]);
    });
});

describe("transiciones del agente (record_result)", () => {
    it("APPLIED solo desde APPROVED o NEEDS_USER", () => {
        expect(allowedSources("AGENT", "APPLIED").sort()).toEqual(["APPROVED", "NEEDS_USER"]);
    });

    it("NEEDS_USER solo desde APPROVED o NEEDS_USER: una trabada siempre se aprobó antes", () => {
        expect(allowedSources("AGENT", "NEEDS_USER").sort()).toEqual(["APPROVED", "NEEDS_USER"]);
    });

    it("SKIPPED desde READY, APPROVED o NEEDS_USER", () => {
        expect(allowedSources("AGENT", "SKIPPED").sort()).toEqual(["APPROVED", "NEEDS_USER", "READY"]);
    });

    it("una oferta que nadie aprobó no llega a enviada, ni dando un rodeo por NEEDS_USER", () => {
        const seen = new Set<ApplicationStatusValue>();
        const pending: ApplicationStatusValue[] = ["READY"];
        while (pending.length) {
            for (const next of allowedTargets("AGENT", pending.pop()!)) {
                if (seen.has(next)) continue;
                seen.add(next);
                pending.push(next);
            }
        }
        expect([...seen]).toEqual(["SKIPPED"]);
    });

    it("no toca lo enviado, lo guardado ni lo descartado, y nunca aprueba ni devuelve a la cola", () => {
        for (const from of ["APPLIED", "INTERVIEW", "REJECTED", "NO_RESPONSE", "SAVED", "SKIPPED"] as const) {
            expect(allowedTargets("AGENT", from), from).toEqual([]);
        }
        for (const from of APPLICATION_STATUSES) {
            for (const to of ["READY", "APPROVED", "SAVED", "INTERVIEW", "REJECTED", "NO_RESPONSE"] as const) {
                expect(canTransition("AGENT", from, to), `${from} -> ${to}`).toBe(false);
            }
        }
    });
});

describe("transiciones del agente con una respuesta de la empresa (record_reply)", () => {
    it("solo desde una enviada que espera respuesta; una sin respuesta además se reabre", () => {
        expect(AGENT_REPLY_TRANSITIONS).toMatchObject({
            APPLIED: ["INTERVIEW", "REJECTED"],
            INTERVIEW: ["REJECTED"],
            NO_RESPONSE: ["APPLIED", "INTERVIEW", "REJECTED"],
        });
        for (const from of ["READY", "APPROVED", "NEEDS_USER", "SAVED", "SKIPPED", "REJECTED"] as const) {
            expect(allowedTargets("AGENT_REPLY", from), from).toEqual([]);
        }
    });

    it("alcanza para todo lo que puede traer una respuesta", () => {
        const step = (status: string) => ({ type: "STATUS", status });
        for (const status of AWAITING_REPLY_STATUSES) {
            for (const reply of RECORDED_REPLIES) {
                for (const events of [[], [step("INTERVIEW"), step(status)]]) {
                    const to = replyTarget(reply, { status, events });
                    if (to) expect(canTransition("AGENT_REPLY", status, to), `${status} con ${reply} -> ${to}`).toBe(true);
                }
            }
        }
    });

    it("no agranda lo que puede record_result", () => {
        for (const from of ["APPLIED", "INTERVIEW", "NO_RESPONSE"] as const) expect(allowedTargets("AGENT", from), from).toEqual([]);
    });
});

describe("transitionPatch", () => {
    it("entrar a la cola, aprobarla o descartarla borra desde cuándo faltaba la publicación: se vuelve a contar de cero", () => {
        for (const status of ["SAVED", "SKIPPED", "NEEDS_USER", "READY"]) {
            for (const to of ["READY", "APPROVED", "SKIPPED"] as const) {
                expect(transitionPatch({ status, appliedAt: null }, to), `${status} → ${to}`).toMatchObject({ linkMissedAt: null });
            }
        }
        for (const to of ["SAVED", "NEEDS_USER", "APPLIED"] as const) {
            expect(transitionPatch({ status: "APPROVED", appliedAt: null }, to), to).not.toHaveProperty("linkMissedAt");
        }
    });

    it("al pasar a enviada pone la fecha de envío si faltaba", () => {
        expect(transitionPatch({ status: "NEEDS_USER", appliedAt: null }, "APPLIED", { now: NOW })).toEqual({ status: "APPLIED", appliedAt: NOW });
    });

    it("no reescribe una fecha de envío que ya estaba", () => {
        expect(transitionPatch({ status: "NEEDS_USER", appliedAt: SENT_AT }, "APPLIED", { now: NOW })).toEqual({ status: "APPLIED" });
        expect(transitionPatch({ status: "INTERVIEW", appliedAt: SENT_AT }, "APPLIED", { now: NOW })).toEqual({ status: "APPLIED" });
    });

    it("corregir entre estados de enviada no inventa una fecha de envío: ya estaba enviada desde antes", () => {
        expect(transitionPatch({ status: "INTERVIEW", appliedAt: null }, "APPLIED", { now: NOW })).toEqual({ status: "APPLIED" });
        expect(transitionPatch({ status: "REJECTED", appliedAt: null }, "APPLIED", { now: NOW })).toEqual({ status: "APPLIED" });
    });

    it("la que no respondió conserva su fecha de envío, también al corregirla", () => {
        expect(transitionPatch({ status: "APPLIED", appliedAt: SENT_AT }, "NO_RESPONSE", { now: NOW })).toEqual({ status: "NO_RESPONSE" });
        expect(transitionPatch({ status: "NO_RESPONSE", appliedAt: null }, "APPLIED", { now: NOW })).toEqual({ status: "APPLIED" });
    });

    it("al volver a la cola o a aprobada limpia la fecha de envío", () => {
        expect(transitionPatch({ status: "APPROVED", appliedAt: SENT_AT }, "READY")).toMatchObject({ status: "READY", appliedAt: null });
        expect(transitionPatch({ status: "NEEDS_USER", appliedAt: SENT_AT }, "APPROVED", { approvedBy: "USER" })).toMatchObject({
            status: "APPROVED",
            appliedAt: null,
        });
    });

    it("al salir de descartada limpia el motivo y el detalle", () => {
        expect(transitionPatch({ status: "SKIPPED", appliedAt: null }, "READY")).toMatchObject({ skipReason: null, skipDetail: null });
        expect(transitionPatch({ status: "SKIPPED", appliedAt: null }, "APPLIED", { now: NOW })).toMatchObject({ skipReason: null, skipDetail: null });
        expect(transitionPatch({ status: "READY", appliedAt: null }, "SAVED")).not.toHaveProperty("skipReason");
    });

    it("al aprobar anota quién aprobó; sin origen declarado no queda el de una aprobación anterior", () => {
        expect(transitionPatch({ status: "READY", appliedAt: null }, "APPROVED", { approvedBy: "USER" })).toMatchObject({ approvedBy: "USER" });
        expect(transitionPatch({ status: "READY", appliedAt: null }, "APPROVED", { approvedBy: "AGENT" })).toMatchObject({ approvedBy: "AGENT" });
        expect(transitionPatch({ status: "NEEDS_USER", appliedAt: null }, "APPROVED")).toMatchObject({ approvedBy: null });
    });

    it("al pasar de enviada a guardada conserva la fecha de envío (si faltaba la anota) y quién aprobó", () => {
        expect(transitionPatch({ status: "APPLIED", appliedAt: SENT_AT }, "SAVED")).toEqual({ status: "SAVED" });
        expect(transitionPatch({ status: "APPLIED", appliedAt: null }, "SAVED", { now: NOW })).toEqual({ status: "SAVED", appliedAt: NOW });
        expect(transitionPatch({ status: "READY", appliedAt: null }, "SAVED")).not.toHaveProperty("appliedAt");
    });

    it("al dejar de estar aprobada sin enviarse borra quién aprobó", () => {
        for (const to of ["READY", "SKIPPED", "SAVED"] as const) {
            expect(transitionPatch({ status: "APPROVED", appliedAt: null }, to), to).toMatchObject({ approvedBy: null });
        }
    });

    it("enviada, trabada, entrevista y rechazada conservan quién aprobó", () => {
        expect(transitionPatch({ status: "APPROVED", appliedAt: null }, "APPLIED", { now: NOW })).not.toHaveProperty("approvedBy");
        expect(transitionPatch({ status: "APPROVED", appliedAt: null }, "NEEDS_USER")).toEqual({ status: "NEEDS_USER" });
        expect(transitionPatch({ status: "APPLIED", appliedAt: SENT_AT }, "INTERVIEW")).toEqual({ status: "INTERVIEW" });
        expect(transitionPatch({ status: "INTERVIEW", appliedAt: SENT_AT }, "REJECTED")).toEqual({ status: "REJECTED" });
    });
});
