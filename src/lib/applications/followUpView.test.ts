import { describe, expect, it } from "vitest";
import type { FollowUpItem, FollowUpItemState } from "./followUpQuery";
import { canNoteFollowUp, FOLLOW_UP_LIST_SIZE, followUpText, groupFollowUps, orderFollowUps } from "./followUpView";

const state = (overrides: Partial<FollowUpItemState> = {}): FollowUpItemState => ({
    urgency: "OVERDUE",
    count: 0,
    dueAt: "2026-12-20T12:00:00.000Z",
    daysSinceApplied: 9,
    lastFact: null,
    daysSinceFact: null,
    interviewAt: null,
    ...overrides,
});

const item = (id: string, overrides: Partial<FollowUpItemState> = {}): FollowUpItem => ({
    id,
    jobTitle: "Backend Developer",
    company: "Acme",
    link: null,
    status: "APPLIED",
    appliedAt: "2026-12-13T12:00:00.000Z",
    contactEmail: null,
    closable: false,
    state: state(overrides),
});

describe("followUpText", () => {
    it("sin respuesta, dice cuándo se envió y cuántas veces se escribió", () => {
        expect(followUpText(state())).toBe("Enviada hace 9 días, sin respuesta.");
        expect(followUpText(state({ count: 1, daysSinceApplied: 16 }))).toBe("Enviada hace 16 días, sin respuesta. Ya escribiste una vez.");
        expect(followUpText(state({ count: 2, daysSinceApplied: 30, urgency: "COLD", dueAt: null }))).toBe(
            "Enviada hace 30 días, sin respuesta. Ya escribiste 2 veces."
        );
    });

    it("con una respuesta sin contestar, dice hace cuánto llegó", () => {
        const reply = { lastFact: "REPLY", urgency: "URGENT" } as const;
        expect(followUpText(state({ ...reply, daysSinceFact: 1 }))).toBe("Te respondieron hace 1 día y no anotaste que contestaste.");
        expect(followUpText(state({ ...reply, daysSinceFact: 3 }))).toBe("Te respondieron hace 3 días y no anotaste que contestaste.");
        expect(followUpText(state({ ...reply, daysSinceFact: 6, count: 1 }))).toBe("Te respondieron hace 6 días. Ya escribiste una vez.");
    });

    it("en entrevista propone agradecer, sin dar por hecho que ya fue ni cuándo", () => {
        const interview = { lastFact: "INTERVIEW", daysSinceFact: 2 } as const;
        expect(followUpText(state({ ...interview, urgency: "URGENT" }))).toBe("¿Ya tuviste la entrevista? Buen momento para agradecer.");
        expect(followUpText(state({ ...interview, count: 1 }))).toBe("En entrevista, sin novedades anotadas. Ya escribiste una vez.");
        expect(followUpText(state({ ...interview, urgency: "COLD", dueAt: null }))).toBe("En entrevista, sin novedades anotadas.");
    });
});

describe("followUpText con la fecha de la entrevista", () => {
    const NOW = new Date("2026-12-24T12:00:00.000Z");
    const loaded = { lastFact: "INTERVIEW", interviewAt: "2027-01-12T18:00:00.000Z" } as const;
    const text = (overrides: Partial<FollowUpItemState>, timeZone: string | null = "America/Argentina/Buenos_Aires") =>
        followUpText(state({ ...loaded, ...overrides }), timeZone ? { timeZone, now: NOW } : undefined);

    it("mientras espera dice cuándo es, en la hora del usuario", () => {
        expect(text({ urgency: "WAITING" })).toBe("Entrevista el 12 de enero, 15:00.");
        expect(text({ urgency: "WAITING" }, "Europe/Madrid")).toBe("Entrevista el 12 de enero, 19:00.");
        // En el servidor no se sabe la zona: no se dice una hora que después cambia
        expect(text({ urgency: "WAITING" }, null)).toBe("Tenés una entrevista cargada.");
    });

    it("al día siguiente propone agradecer y dice cuándo fue", () => {
        const past = { urgency: "URGENT", interviewAt: "2026-12-22T18:00:00.000Z", daysSinceFact: 1 } as const;
        expect(text(past)).toBe("La entrevista fue el 22 de diciembre. Buen momento para agradecer.");
        expect(text(past, null)).toBe("Ya pasó la entrevista. Buen momento para agradecer.");
    });

    it("ya agradecida o fría, dice lo de siempre", () => {
        expect(text({ urgency: "OVERDUE", count: 1 })).toBe("En entrevista, sin novedades anotadas. Ya escribiste una vez.");
        expect(text({ urgency: "COLD", dueAt: null })).toBe("En entrevista, sin novedades anotadas.");
    });
});

describe("canNoteFollowUp", () => {
    const NOW = new Date("2026-12-24T12:00:00.000Z");
    const can = (overrides: Partial<FollowUpItemState>, now: Date | undefined = NOW) => canNoteFollowUp(state(overrides), now);

    it("siempre que ya toca o está fría", () => {
        for (const urgency of ["URGENT", "OVERDUE", "COLD"] as const) expect(canNoteFollowUp(state({ urgency }), undefined)).toBe(true);
    });

    it("el mismo día de la respuesta", () => {
        expect(can({ urgency: "WAITING", lastFact: "REPLY", daysSinceFact: 0 })).toBe(true);
    });

    it("el mismo día de la entrevista, cuando ya empezó; antes no, y sin saber la hora tampoco", () => {
        const waiting = { urgency: "WAITING", lastFact: "INTERVIEW" } as const;
        expect(can({ ...waiting, interviewAt: "2026-12-24T11:00:00.000Z" })).toBe(true);
        expect(can({ ...waiting, interviewAt: "2026-12-24T12:00:01.000Z" })).toBe(false);
        expect(canNoteFollowUp(state({ ...waiting, interviewAt: "2026-12-24T11:00:00.000Z" }), undefined)).toBe(false);
    });
});

describe("groupFollowUps", () => {
    it("las recién respondidas se ven aparte, sin contarse entre las que esperan; ya contestadas esperan como las demás", () => {
        const replied = (id: string, overrides: Partial<FollowUpItemState> = {}) => item(id, { urgency: "WAITING", lastFact: "REPLY", daysSinceFact: 0, dueAt: "2026-12-25T10:00:00.000Z", ...overrides });
        const items = [
            replied("antes"),
            replied("última", { dueAt: "2026-12-25T11:00:00.000Z" }),
            replied("contestada", { count: 1, dueAt: "2026-12-27T10:00:00.000Z" }),
            item("vencida"),
        ];
        const view = groupFollowUps(items);
        expect(view.replied.items.map(({ id }) => id)).toEqual(["última", "antes"]);
        expect(view.replied.total).toBe(2);
        expect(view.waiting).toEqual({ count: 1, nextDueAt: "2026-12-27T10:00:00.000Z" });
        expect(view.today.items.map(({ id }) => id)).toEqual(["vencida"]);
    });

    it("las que tienen la entrevista cargada y esperan se ven aparte, por fecha, y no se cuentan entre las que esperan", () => {
        const upcoming = (id: string, interviewAt: string) => item(id, { urgency: "WAITING", lastFact: "INTERVIEW", interviewAt, dueAt: "2026-12-26T12:00:00.000Z" });
        const view = groupFollowUps([
            upcoming("después", "2027-01-12T18:00:00.000Z"),
            upcoming("antes", "2026-12-28T18:00:00.000Z"),
            item("espera", { urgency: "WAITING", dueAt: "2026-12-29T12:00:00.000Z" }),
            // Ya le agradeció: espera el segundo mensaje como cualquiera
            { ...upcoming("agradecida", "2026-12-20T18:00:00.000Z"), state: state({ urgency: "WAITING", lastFact: "INTERVIEW", count: 1, interviewAt: "2026-12-20T18:00:00.000Z", dueAt: "2026-12-30T12:00:00.000Z" }) },
        ]);

        expect(view.interviews.items.map(({ id }) => id)).toEqual(["antes", "después"]);
        expect(view.interviews.total).toBe(2);
        expect(view.waiting).toEqual({ count: 2, nextDueAt: "2026-12-29T12:00:00.000Z" });
        expect(view.today.total).toBe(0);
    });

    it("para seguir son las urgentes y las vencidas; las que esperan y las frías van aparte", () => {
        const view = groupFollowUps([
            item("espera-2", { urgency: "WAITING", dueAt: "2026-12-29T12:00:00.000Z" }),
            item("fria", { urgency: "COLD", dueAt: null }),
            item("vencida"),
            item("espera-1", { urgency: "WAITING", dueAt: "2026-12-26T12:00:00.000Z" }),
            item("espera-sin-fecha", { urgency: "WAITING", count: 2, dueAt: null }),
            item("urgente", { urgency: "URGENT" }),
        ]);

        expect(view.today.items.map(({ id }) => id)).toEqual(["urgente", "vencida"]);
        expect(view.today.total).toBe(2);
        expect(view.waiting).toEqual({ count: 3, nextDueAt: "2026-12-26T12:00:00.000Z" });
        expect(view.cold.items.map(({ id }) => id)).toEqual(["fria"]);
    });

    it("sin fecha próxima cuando ninguna de las que esperan la tiene", () => {
        expect(groupFollowUps([]).waiting).toEqual({ count: 0, nextDueAt: null });
        expect(groupFollowUps([item("a", { urgency: "WAITING", count: 2, dueAt: null })]).waiting).toEqual({ count: 1, nextDueAt: null });
    });

    it("entre las vencidas, primero aquellas en las que la empresa hizo algo y después las más recientes", () => {
        const view = groupFollowUps([
            item("vieja", { dueAt: "2026-06-01T12:00:00.000Z" }),
            item("reciente", { dueAt: "2026-12-22T12:00:00.000Z" }),
            item("respondida", { dueAt: "2026-12-01T12:00:00.000Z", lastFact: "REPLY", daysSinceFact: 20 }),
        ]);

        expect(view.today.items.map(({ id }) => id)).toEqual(["respondida", "reciente", "vieja"]);
    });

    it.each([15, 60, 100])("con %i frías recientes por delante, igual llegan todas las que se pueden cerrar juntas, de la más vieja a la más nueva", (recent) => {
        const cold = { urgency: "COLD", dueAt: null } as const;
        const sentOn = (index: number) => new Date(Date.UTC(2026, 10, 20) - index * 24 * 60 * 60 * 1000).toISOString();
        // Como las manda la consulta: de la más nueva a la más vieja
        const items = Array.from({ length: recent + 80 }, (_, index) => ({ ...item(`c${index}`, cold), appliedAt: sentOn(index), closable: index >= recent }));

        const list = groupFollowUps(items).cold;

        expect(list.total).toBe(recent + 80);
        expect(list.items.slice(0, 80).map(({ id }) => id)).toEqual(items.slice(recent).reverse().map(({ id }) => id));
        // Después las demás, como venían
        expect(list.items.slice(80).map(({ id }) => id)).toEqual(items.slice(0, Math.min(recent, FOLLOW_UP_LIST_SIZE - 80)).map(({ id }) => id));
    });

    it("con cientos manda una parte de cada lista y el total de verdad", () => {
        const many = Array.from({ length: 300 }, (_, index) => [item(`v${index}`), item(`f${index}`, { urgency: "COLD", dueAt: null })]).flat();

        const view = groupFollowUps(many);

        expect(view.today).toMatchObject({ total: 300 });
        expect(view.today.items).toHaveLength(FOLLOW_UP_LIST_SIZE);
        expect(view.cold).toMatchObject({ total: 300 });
        expect(view.cold.items).toHaveLength(FOLLOW_UP_LIST_SIZE);
    });
});

describe("orderFollowUps", () => {
    const items = [
        item("fría", { urgency: "COLD", dueAt: null }),
        item("espera sin fecha", { urgency: "WAITING", count: 2, dueAt: null }),
        item("espera hasta el 30", { urgency: "WAITING", dueAt: "2026-12-30T12:00:00.000Z" }),
        item("espera hasta el 28", { urgency: "WAITING", dueAt: "2026-12-28T12:00:00.000Z" }),
        item("entrevista", { urgency: "WAITING", lastFact: "INTERVIEW", interviewAt: "2027-01-12T18:00:00.000Z", dueAt: "2027-01-13T18:00:00.000Z" }),
        item("vencida"),
        item("urgente", { urgency: "URGENT", lastFact: "REPLY", daysSinceFact: 2 }),
    ];
    const ids = (includeCold: boolean) => orderFollowUps(items, includeCold).map(({ id }) => id);

    it("primero las de hoy, después las entrevistas y al final las que esperan, por cuándo toca escribir", () => {
        expect(ids(false)).toEqual(["urgente", "vencida", "entrevista", "espera hasta el 28", "espera hasta el 30", "espera sin fecha"]);
    });

    it("las frías van últimas y solo si se piden", () => {
        expect(ids(true)).toEqual([...ids(false), "fría"]);
    });
});
