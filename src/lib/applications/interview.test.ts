import { describe, expect, it } from "vitest";
import { canAddInterview, findRepeatedContact, findStart, icsFileName, interviewTitle, nextRound, splitInterviews, type InterviewItem } from "./interview";

const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const item = (id: string, startsAt: string, round = 1): InterviewItem => ({
    id, round, startsAt, timeZone: "America/New_York", durationMinutes: null, platform: null, meetingUrl: null, notes: null, outcome: null,
});

describe("splitInterviews", () => {
    const past = item("pasada", "2026-12-20T12:00:00.000Z");
    const older = item("vieja", "2026-12-01T12:00:00.000Z");
    const soon = item("próxima", "2026-12-28T12:00:00.000Z");
    const later = item("después", "2027-01-12T12:00:00.000Z");

    it("primero la próxima; las demás, de la más nueva a la más vieja", () => {
        const { main, others } = splitInterviews([later, past, soon, older], NOW);
        expect(main?.id).toBe("próxima");
        expect(others.map(({ id }) => id)).toEqual(["después", "pasada", "vieja"]);
    });

    it("si ya pasaron todas, la última; la que está en curso sigue siendo la próxima", () => {
        expect(splitInterviews([older, past], NOW).main?.id).toBe("pasada");
        expect(splitInterviews([item("ahora", "2026-12-24T11:30:00.000Z"), later], NOW).main?.id).toBe("ahora");
        expect(splitInterviews([], NOW)).toEqual({ main: null, others: [] });
    });
});

describe("findStart", () => {
    const NEW_YORK = "America/New_York";
    // La 01:30 del 1 de noviembre pasa dos veces: a las 05:30 y a las 06:30 UTC
    const second = new Date("2026-11-01T06:30:00.000Z");

    it("mientras no se toque, la hora leída de la invitación es ese instante exacto, también si se repite", () => {
        expect(findStart("2026-11-01T01:30", NEW_YORK, [second])).toEqual({ at: second, kind: "EXACT" });
        // Si las dos sirven, vale la primera: la de la invitación va antes que la guardada
        const first = new Date("2026-11-01T05:30:00.000Z");
        expect(findStart("2026-11-01T01:30", NEW_YORK, [second, first])).toEqual({ at: second, kind: "EXACT" });
        expect(findStart("2026-11-01T01:30", NEW_YORK, [first, second])).toEqual({ at: first, kind: "EXACT" });
    });

    it("sin un instante conocido, o si se cambió el día, la hora o la zona, vale lo escrito", () => {
        expect(findStart("2026-11-01T01:30", NEW_YORK, [])).toEqual({ at: new Date("2026-11-01T05:30:00.000Z"), kind: "REPEATED" });
        expect(findStart("2026-11-01T03:30", NEW_YORK, [second])).toEqual({ at: new Date("2026-11-01T08:30:00.000Z"), kind: "EXACT" });
        expect(findStart("2026-11-01T01:30", "UTC", [second])).toEqual({ at: new Date("2026-11-01T01:30:00.000Z"), kind: "EXACT" });
    });

    it("a medio escribir no es ninguna", () => {
        expect(findStart("2026-11-01T", NEW_YORK, [second])).toBeNull();
        expect(findStart("2026-11-01T01:30", "", [second])).toBeNull();
    });
});

describe("lo que se ofrece y cómo se nombra", () => {
    it("solo se carga en una enviada que sigue abierta", () => {
        expect(["APPLIED", "NO_RESPONSE", "INTERVIEW"].every(canAddInterview)).toBe(true);
        expect(["REJECTED", "SAVED", "READY", "APPROVED", "SKIPPED", "NEEDS_USER", "?"].some(canAddInterview)).toBe(false);
    });

    it("la ronda propuesta es la que sigue", () => {
        expect(nextRound([])).toBe(1);
        expect(nextRound([item("a", "2026-12-20T12:00:00.000Z", 3), item("b", "2026-12-20T12:00:00.000Z", 1)])).toBe(4);
    });

    it("el título del calendario dice el puesto, la empresa y la ronda", () => {
        const app = { jobTitle: "Backend Developer", company: "Acme" };
        expect(interviewTitle(app, 1)).toBe("Entrevista: Backend Developer en Acme");
        expect(interviewTitle(app, 2)).toBe("Entrevista: Backend Developer en Acme (ronda 2)");
        expect(interviewTitle({ ...app, company: null }, 1)).toBe("Entrevista: Backend Developer");
    });

    it("el archivo tiene un nombre que sirve en cualquier sistema", () => {
        expect(icsFileName({ jobTitle: "x", company: "Compañía / Ñandú S.A." })).toBe("entrevista-compania-nandu-s-a.ics");
        expect(icsFileName({ jobTitle: "日本", company: null })).toBe("entrevista.ics");
    });
});

describe("findRepeatedContact", () => {
    const ana = { id: "c1", company: "Umbral Salud", name: "Ana", email: "Ana@umbral.example" };

    it("es el mismo si coinciden el mail y la empresa, sin mirar mayúsculas ni acentos", () => {
        expect(findRepeatedContact([ana], { email: "ana@UMBRAL.example", company: "úmbral salud " })).toBe(ana);
    });

    it("con otro mail, sin mail, en otra empresa o si es el mismo que se edita, no", () => {
        expect(findRepeatedContact([ana], { email: "luis@umbral.example", company: "Umbral Salud" })).toBeNull();
        expect(findRepeatedContact([{ ...ana, email: null }], { email: null, company: "Umbral Salud" })).toBeNull();
        expect(findRepeatedContact([ana], { email: "ana@umbral.example", company: "Acme" })).toBeNull();
        expect(findRepeatedContact([ana], { email: "ana@umbral.example", company: "Umbral Salud" }, "c1")).toBeNull();
    });
});
