import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ jobApplication: { findMany: vi.fn(), findFirst: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { LIMITS } from "@/lib/validation";
import { findFollowUps, findReplyCandidates, hasReplyCandidates } from "./followUpQuery";
import { groupFollowUps } from "./followUpView";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const row = (id: string, status: string, days: number, events: object[] = []) => ({
    id, jobTitle: "Backend Developer", company: "Acme", link: null, status, date: ago(days), appliedAt: ago(days) as Date | null, events, interviews: [] as object[], contacts: [] as object[],
});

beforeEach(() => vi.clearAllMocks());

describe("findFollowUps", () => {
    it("lee solo las enviadas del perfil que siguen abiertas, con tope y sin textos largos", async () => {
        db.jobApplication.findMany.mockResolvedValue([]);

        await findFollowUps("profile-1", NOW);

        expect(db.jobApplication.findMany).toHaveBeenCalledTimes(1);
        const { where, take, select } = db.jobApplication.findMany.mock.calls[0][0];
        expect(where).toEqual({ profileId: "profile-1", status: { in: ["APPLIED", "INTERVIEW"] } });
        expect(take).toBe(LIMITS.applicationsPerProfile);
        expect(Object.keys(select).sort()).toEqual(["appliedAt", "company", "contacts", "date", "events", "id", "interviews", "jobTitle", "link", "status"]);
        expect(select.events.select).toEqual({ type: true, status: true, occurredAt: true, approximate: true });
        expect(select.interviews).toEqual({ select: { startsAt: true, createdAt: true } });
        // El último cargado de los que tienen mail, y solo el mail
        expect(select.contacts).toEqual({ where: { email: { not: null } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { email: true } });
    });

    it("devuelve cada una con su estado y las fechas como texto ISO", async () => {
        db.jobApplication.findMany.mockResolvedValue([
            row("a", "APPLIED", 9),
            row("b", "APPLIED", 90, [
                { type: "FOLLOW_UP", status: null, occurredAt: ago(80), approximate: false },
                { type: "FOLLOW_UP", status: null, occurredAt: ago(70), approximate: false },
            ]),
        ]);

        const items = await findFollowUps("profile-1", NOW);

        expect(items[0]).toEqual({
            id: "a",
            jobTitle: "Backend Developer",
            company: "Acme",
            link: null,
            status: "APPLIED",
            appliedAt: ago(9).toISOString(),
            contactEmail: null,
            closable: false,
            state: { urgency: "OVERDUE", count: 0, dueAt: ago(2).toISOString(), daysSinceApplied: 9, lastFact: null, daysSinceFact: null, interviewAt: null },
        });
        expect(items[1]).toMatchObject({ id: "b", closable: true, state: { urgency: "COLD", count: 2, dueAt: null } });
    });

    it("usa la fecha de la entrevista cargada, y el mail es el del contacto de la postulación", async () => {
        const startsAt = new Date(NOW.getTime() + 60_000);
        db.jobApplication.findMany.mockResolvedValue([
            { ...row("a", "INTERVIEW", 9, [{ type: "STATUS", status: "INTERVIEW", occurredAt: ago(5), approximate: false }]), interviews: [{ startsAt, createdAt: NOW }], contacts: [{ email: "ana@acme.example" }] },
        ]);

        const [item] = await findFollowUps("profile-1", NOW);

        expect(item).toMatchObject({ contactEmail: "ana@acme.example", state: { urgency: "WAITING", interviewAt: startsAt.toISOString() } });
        expect(item).not.toHaveProperty("interviews");
        expect(item).not.toHaveProperty("contacts");
    });

    it("una de antes de que se guardara la fecha de envío lleva seguimiento igual, desde la fecha de carga", async () => {
        const startsAt = ago(-3);
        db.jobApplication.findMany.mockResolvedValue([
            { ...row("vieja", "APPLIED", 90), appliedAt: null },
            row("nueva", "APPLIED", 9),
            { ...row("entrevista", "INTERVIEW", 40, [{ type: "STATUS", status: "INTERVIEW", occurredAt: ago(1), approximate: false }]), appliedAt: null, interviews: [{ startsAt, createdAt: ago(1) }] },
            { ...row("respondida", "APPLIED", 50, [{ type: "REPLY", status: null, occurredAt: ago(2), approximate: false }]), appliedAt: null },
        ]);

        const items = await findFollowUps("profile-1", NOW);

        // Ordenadas por cuándo se enviaron, tengan o no la fecha guardada
        expect(items.map(({ id }) => id)).toEqual(["nueva", "entrevista", "respondida", "vieja"]);
        expect(items[3]).toMatchObject({ appliedAt: ago(90).toISOString(), closable: true, state: { urgency: "COLD", daysSinceApplied: 90 } });
        expect(items[0]).not.toHaveProperty("date");
        const view = groupFollowUps(items);
        expect(view.interviews.items).toMatchObject([{ id: "entrevista", state: { interviewAt: startsAt.toISOString() } }]);
        expect(view.today.items.map(({ id }) => id)).toEqual(["respondida", "nueva"]);
    });

    it("quien nunca anotó un seguimiento no ve sus enviadas de hace meses para seguir hoy: van a las frías y se cierran juntas", async () => {
        db.jobApplication.findMany.mockResolvedValue([61, 90, 150, 300].map((days) => row(`hace-${days}`, "APPLIED", days)));

        const view = groupFollowUps(await findFollowUps("profile-1", NOW));

        expect(view.today.total).toBe(0);
        expect(view.waiting.count).toBe(0);
        expect(view.cold.total).toBe(4);
        expect(view.cold.items.every((item) => item.closable)).toBe(true);
    });
});

describe("las que pueden recibir una respuesta", () => {
    const where = { profileId: "profile-1", status: { in: ["APPLIED", "INTERVIEW", "NO_RESPONSE"] } };

    it("son las enviadas del perfil que no fueron rechazadas, también las cerradas sin respuesta, con tope", async () => {
        const base = { jobTitle: "Backend Developer", company: "Acme" };
        db.jobApplication.findMany.mockResolvedValue([
            { id: "a", ...base, status: "NO_RESPONSE", appliedAt: ago(90) },
            { id: "b", ...base, status: "APPLIED", appliedAt: null },
        ]);

        expect(await findReplyCandidates("profile-1")).toEqual([
            { id: "a", ...base, status: "NO_RESPONSE", appliedAt: ago(90).toISOString() },
            { id: "b", ...base, status: "APPLIED", appliedAt: null },
        ]);

        const query = db.jobApplication.findMany.mock.calls[0][0];
        expect(query.where).toEqual(where);
        expect(query.take).toBe(LIMITS.applicationsPerProfile);
        expect(Object.keys(query.select).sort()).toEqual(["appliedAt", "company", "id", "jobTitle", "status"]);
    });

    it("dice si hay alguna sin traerlas", async () => {
        db.jobApplication.findFirst.mockResolvedValueOnce({ id: "a" }).mockResolvedValueOnce(null);
        expect(await hasReplyCandidates("profile-1")).toBe(true);
        expect(await hasReplyCandidates("profile-1")).toBe(false);
        expect(db.jobApplication.findFirst).toHaveBeenCalledWith({ where, select: { id: true } });
    });
});
