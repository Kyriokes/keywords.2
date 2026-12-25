import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
interface AppRow extends Row { id: string; profileId: string; status: string; appliedAt: Date | null; jobTitle: string }
interface InterviewRow extends Row { id: string; applicationId: string; profileId: string; startsAt: Date; notes: string | null; outcome: string | null }
interface ContactRow extends Row { id: string; applicationId: string | null; profileId: string; name: string; company: string; email: string | null; role: string }

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    findProfile: vi.fn(),
    revalidatePath: vi.fn(),
    withProfileLock: vi.fn(),
    hasStorageFor: vi.fn(),
    findInterviews: vi.fn(),
    findContacts: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: mocks.auth }));
// El cliente global solo lee: toda escritura tiene que ir por el `tx` del candado
vi.mock("@/lib/prisma", () => ({
    default: { profile: { findUnique: mocks.findProfile }, interview: { findMany: mocks.findInterviews }, contact: { findMany: mocks.findContacts } },
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/profileLock", () => ({ withProfileLock: mocks.withProfileLock }));
vi.mock("@/lib/storageQuota", async (original) => ({ ...(await original<object>()), hasStorageFor: mocks.hasStorageFor }));

import { LIMITS } from "@/lib/validation";
import {
    addContact, addInterview, editContact, editInterview, getApplicationPeople, moveContact, removeContact, removeInterview, setInterviewOutcome,
} from "./interview-actions";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const STARTS = "2027-01-12T18:00:00.000Z";

let apps: AppRow[];
let events: Row[];
let interviews: InterviewRow[];
let contacts: ContactRow[];

/** Igualdad, y `not: null`. Cualquier otro filtro falla el test. */
const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([key, expected]) => {
        if (expected === undefined) throw new Error(`Filtro vacío: ${key}`);
        if (expected instanceof Date) return (row[key] as Date).getTime() === expected.getTime();
        if (expected === null || typeof expected !== "object") return row[key] === expected;
        if (JSON.stringify(expected) === '{"not":null}') return row[key] !== null;
        throw new Error(`Filtro sin simular: ${key}`);
    });

const table = <T extends Row>(name: string, rows: () => T[], set: (rows: T[]) => void) => ({
    findFirst: async ({ where }: { where: Row }) => rows().find((row) => matches(row, where)) ?? null,
    findMany: async ({ where }: { where: Row }) => rows().filter((row) => matches(row, where)),
    count: async ({ where }: { where: Row }) => rows().filter((row) => matches(row, where)).length,
    create: async ({ data }: { data: Row }) => {
        const row = { id: `${name}-${rows().length + 1}`, outcome: null, ...data } as unknown as T;
        set([...rows(), row]);
        return row;
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const found = rows().filter((row) => matches(row, where));
        found.forEach((row) => Object.assign(row, data));
        return { count: found.length };
    },
    deleteMany: async ({ where }: { where: Row }) => {
        const kept = rows().filter((row) => !matches(row, where));
        const count = rows().length - kept.length;
        set(kept);
        return { count };
    },
});

const interviewTable = table("interview", () => interviews, (rows) => (interviews = rows));
const contactTable = table("contact", () => contacts, (rows) => (contacts = rows));
const tx = {
    jobApplication: {
        ...table("app", () => apps, (rows) => (apps = rows)),
        findFirst: async ({ where }: { where: Row }) => {
            const app = apps.find((row) => matches(row, where));
            return app ? { ...app, interviews: interviews.filter(({ applicationId }) => applicationId === app.id) } : null;
        },
    },
    applicationEvent: { create: async ({ data }: { data: Row }) => void events.push(data) },
    interview: interviewTable,
    contact: {
        ...contactTable,
        findMany: async (args: { where: Row }) =>
            (await contactTable.findMany(args)).map((row) => ({ ...row, application: apps.find(({ id }) => id === row.applicationId) ?? null })),
    },
};

const addApp = (id: string, status: string, profileId = "profile-1") =>
    apps.push({ id, profileId, status, appliedAt: new Date("2026-12-10T12:00:00.000Z"), jobTitle: `Puesto ${id}` });
const statusOf = (id: string) => apps.find((app) => app.id === id)?.status;
const input = (extra: object = {}) => ({
    startsAt: STARTS, timeZone: "America/New_York", round: 1, durationMinutes: 45, platform: "Meet", meetingUrl: "https://meet.google.com/abc", notes: "Llevar portfolio", ...extra,
});
const person = (extra: object = {}) => ({ name: "Ana", company: "Acme", email: "ana@acme.example", role: "RECRUITER" as const, ...extra });
const create = async (applicationId = "a", extra: object = {}) => {
    const result = await addInterview(applicationId, input(extra));
    if (!result.ok) throw new Error(result.message);
    return interviews.at(-1)!.id;
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    [apps, events, interviews, contacts] = [[], [], [], []];
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    mocks.findProfile.mockResolvedValue({ id: "profile-1" });
    mocks.hasStorageFor.mockResolvedValue(true);
    let queue: Promise<unknown> = Promise.resolve();
    mocks.withProfileLock.mockImplementation((_profileId: string, fn: (client: typeof tx) => Promise<unknown>) => {
        const run = queue.then(() => fn(tx));
        queue = run.catch(() => undefined);
        return run;
    });
    return () => vi.useRealTimers();
});

describe("addInterview", () => {
    it.each(["APPLIED", "NO_RESPONSE"])("en una %s la guarda y pasa la postulación a entrevista, con su paso en el historial", async (status) => {
        addApp("a", status);

        expect(await addInterview("a", input())).toMatchObject({ ok: true, data: { status: "INTERVIEW", statusChanged: true } });

        expect(interviews).toEqual([
            expect.objectContaining({
                applicationId: "a", profileId: "profile-1", startsAt: new Date(STARTS), timeZone: "America/New_York", round: 1,
                durationMinutes: 45, platform: "Meet", meetingUrl: "https://meet.google.com/abc", notes: "Llevar portfolio",
            }),
        ]);
        expect(statusOf("a")).toBe("INTERVIEW");
        expect(events).toEqual([expect.objectContaining({ applicationId: "a", type: "STATUS", status: "INTERVIEW", actor: "USER", approximate: false })]);
        expect(mocks.withProfileLock).toHaveBeenCalledTimes(1);
        expect(mocks.withProfileLock.mock.calls[0][0]).toBe("profile-1");
        expect(mocks.revalidatePath.mock.calls.flat()).toEqual(["/user/queue", "/user/dashboard"]);
    });

    it("en una que ya estaba en entrevista no toca el estado ni el historial", async () => {
        addApp("a", "INTERVIEW");
        expect(await addInterview("a", input())).toMatchObject({ ok: true, data: { statusChanged: false } });
        expect(interviews).toHaveLength(1);
        expect(events).toEqual([]);
    });

    it.each([
        ["REJECTED", /"Rechazad/],
        ["SAVED", /no figura como enviada/],
        ["READY", /no figura como enviada/],
        ["APPROVED", /no figura como enviada/],
        ["NEEDS_USER", /no figura como enviada/],
        ["SKIPPED", /no figura como enviada/],
    ])("en una %s no se puede, y dice por qué", async (status, message) => {
        addApp("a", status);
        const result = await addInterview("a", input());
        expect(result).toMatchObject({ ok: false, code: "INVALID_STATUS" });
        expect(result.ok ? "" : result.message).toMatch(message);
        expect([interviews, events, statusOf("a")]).toEqual([[], [], status]);
    });

    it("la de otro perfil no existe", async () => {
        addApp("a", "APPLIED", "profile-2");
        expect(await addInterview("a", input())).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect([interviews, statusOf("a")]).toEqual([[], "APPLIED"]);
    });

    it("dos clics guardan una sola; otra a la misma hora con otros datos se rechaza", async () => {
        addApp("a", "APPLIED");
        const results = await Promise.all([addInterview("a", input()), addInterview("a", input())]);
        expect(results.every(({ ok }) => ok)).toBe(true);
        expect(await addInterview("a", input({ notes: "Otra" }))).toMatchObject({ ok: false, code: "ALREADY_EXISTS" });
        expect(interviews).toHaveLength(1);
        expect(events).toHaveLength(1);
    });

    it.each(["APPLIED", "NO_RESPONSE"])("la misma que ya estaba en una %s la pasa igual a entrevista, sin sumar otra", async (status) => {
        addApp("a", status);
        await create();
        apps[0].status = status;
        interviews[0].createdAt = new Date(0);
        events = [];
        expect(await addInterview("a", input({ notes: "Otra" }))).toMatchObject({ ok: false, code: "ALREADY_EXISTS" });
        expect([events, statusOf("a")]).toEqual([[], status]);

        expect(await addInterview("a", input())).toMatchObject({ ok: true, data: { status: "INTERVIEW", statusChanged: true } });
        expect([interviews.length, events.length, statusOf("a")]).toEqual([1, 1, "INTERVIEW"]);
        expect(interviews[0].createdAt).toEqual(NOW);
    });

    it("queda cargada en el mismo instante que el paso que dispara: en \"Para seguir\" cuenta aunque ya haya sido", async () => {
        addApp("a", "NO_RESPONSE");
        await create("a", { startsAt: "2026-12-20T18:00:00.000Z" });
        expect(interviews[0].createdAt).toEqual(NOW);
        expect(events[0].occurredAt).toEqual(NOW);
    });

    it("con el tope alcanzado no guarda ni cambia el estado", async () => {
        addApp("a", "APPLIED");
        for (let index = 0; index < LIMITS.interviewsPerApplication; index++) {
            interviews.push({ id: `i${index}`, applicationId: "a", profileId: "profile-1", startsAt: new Date(index), notes: null, outcome: null });
        }
        expect(await addInterview("a", input())).toMatchObject({ ok: false, code: "LIMIT_REACHED" });
        expect([interviews.length, statusOf("a")]).toEqual([LIMITS.interviewsPerApplication, "APPLIED"]);
    });

    it("todos sus textos cuentan para el espacio de la cuenta: si no entran, tampoco cambia el estado", async () => {
        addApp("a", "APPLIED");
        mocks.hasStorageFor.mockResolvedValue(false);
        expect(await addInterview("a", input())).toMatchObject({ ok: false, code: "STORAGE_FULL" });
        const bytes = "America/New_York".length + "Meet".length + "https://meet.google.com/abc".length + "Llevar portfolio".length;
        expect(mocks.hasStorageFor).toHaveBeenCalledWith(tx, "profile-1", bytes);
        expect([interviews, events, statusOf("a")]).toEqual([[], [], "APPLIED"]);
    });

    it("si la postulación cambia entre la lectura y la escritura, no guarda nada", async () => {
        addApp("a", "APPLIED");
        const read = tx.jobApplication.findFirst;
        vi.spyOn(tx.jobApplication, "findFirst").mockImplementationOnce(async (args) => {
            const found = await read(args);
            apps[0].status = "REJECTED";
            return found;
        });
        expect(await addInterview("a", input())).toMatchObject({ ok: false, code: "CONFLICT" });
        expect([interviews, events, statusOf("a")]).toEqual([[], [], "REJECTED"]);
    });

    it("sin zona, con un link inseguro, con un id inválido o sin sesión no llega a la base", async () => {
        addApp("a", "APPLIED");
        expect(await addInterview("a", input({ timeZone: null }) as never)).toEqual({ ok: false, code: "INVALID_INPUT", message: "Elegí de qué zona horaria es la hora." });
        expect(await addInterview("a", input({ meetingUrl: "http://zoom.us/j/1" }))).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(await addInterview({ not: "" } as never, input())).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        mocks.auth.mockResolvedValue(null);
        await expect(addInterview("a", input())).rejects.toThrow("Unauthorized");
        expect(mocks.withProfileLock).not.toHaveBeenCalled();
    });
});

describe("cambiar una entrevista", () => {
    beforeEach(() => void addApp("a", "APPLIED"));

    it("editarla cambia sus datos y no el estado, aunque la postulación ya esté rechazada", async () => {
        const id = await create();
        apps[0].status = "REJECTED";
        events = [];
        expect(await editInterview(id, input({ startsAt: "2027-01-13T18:00:00.000Z", notes: null }))).toEqual({ ok: true, data: undefined });
        expect(interviews).toEqual([expect.objectContaining({ id, startsAt: new Date("2027-01-13T18:00:00.000Z"), notes: null, applicationId: "a", profileId: "profile-1" })]);
        expect([events, statusOf("a")]).toEqual([[], "REJECTED"]);
    });

    it("no la mueve a la hora de otra de la misma postulación, y sí deja guardar la suya", async () => {
        await create();
        const second = await create("a", { startsAt: "2027-01-20T18:00:00.000Z", round: 2 });
        expect(await editInterview(second, input())).toMatchObject({ ok: false, code: "ALREADY_EXISTS" });
        expect(await editInterview(second, input({ startsAt: "2027-01-20T18:00:00.000Z", round: 3 }))).toMatchObject({ ok: true });
        expect(interviews.map(({ round }) => round)).toEqual([1, 3]);
    });

    it("al editar cuenta solo el texto de más", async () => {
        const id = await create();
        mocks.hasStorageFor.mockClear();
        await editInterview(id, input({ notes: "Llevar portfolio y CV" }));
        expect(mocks.hasStorageFor).toHaveBeenCalledWith(tx, "profile-1", 5);
        mocks.hasStorageFor.mockResolvedValue(false);
        expect(await editInterview(id, input({ notes: "Mucho más texto que antes, sin lugar" }))).toMatchObject({ ok: false, code: "STORAGE_FULL" });
        expect(interviews[0].notes).toBe("Llevar portfolio y CV");
    });

    it("el resultado se anota sin cambiar el estado, tampoco con un rechazo", async () => {
        const id = await create();
        events = [];
        for (const outcome of ["PENDING", "PASSED", "REJECTED", null] as const) {
            expect(await setInterviewOutcome(id, outcome)).toEqual({ ok: true, data: undefined });
            expect(interviews[0].outcome).toBe(outcome);
        }
        expect([events, statusOf("a")]).toEqual([[], "INTERVIEW"]);
        expect(await setInterviewOutcome(id, "MAYBE" as never)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(await setInterviewOutcome(id, undefined as never)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    });

    it("borrarla no cambia el estado", async () => {
        const id = await create();
        events = [];
        expect(await removeInterview(id)).toEqual({ ok: true, data: undefined });
        expect([interviews, events, statusOf("a")]).toEqual([[], [], "INTERVIEW"]);
        expect(await removeInterview(id)).toMatchObject({ ok: false, code: "NOT_FOUND" });
    });

    it("la de otro perfil no se toca", async () => {
        const id = await create();
        const before = structuredClone(interviews);
        mocks.findProfile.mockResolvedValue({ id: "profile-2" });
        for (const result of [await editInterview(id, input({ round: 9 })), await setInterviewOutcome(id, "PASSED"), await removeInterview(id)]) {
            expect(result).toMatchObject({ ok: false, code: "NOT_FOUND" });
        }
        expect(interviews).toEqual(before);
        for (const result of [await editInterview({} as never, input()), await setInterviewOutcome({} as never, null), await removeInterview({} as never)]) {
            expect(result).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
    });
});

describe("contactos", () => {
    beforeEach(() => {
        addApp("a", "APPLIED");
        addApp("b", "INTERVIEW");
        addApp("ajena", "APPLIED", "profile-2");
    });

    it("guarda lo que escribió el usuario en su postulación", async () => {
        expect(await addContact("a", person({ name: " Ana " }))).toEqual({ ok: true, data: { repeated: null } });
        expect(contacts).toEqual([expect.objectContaining({ name: "Ana", company: "Acme", email: "ana@acme.example", role: "RECRUITER", applicationId: "a", profileId: "profile-1" })]);
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/queue");
        expect(mocks.hasStorageFor).toHaveBeenCalledWith(tx, "profile-1", "AnaAcmeana@acme.example".length);
    });

    it("en la postulación de otro perfil no", async () => {
        expect(await addContact("ajena", person())).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect(contacts).toEqual([]);
    });

    it("con el mismo mail y empresa no guarda otro: dice cuál hay y dónde está", async () => {
        await addContact("a", person());
        expect(await addContact("b", person({ name: "Ana P.", email: "ANA@acme.example", company: "acme" }))).toEqual({
            ok: true,
            data: { repeated: { id: "contact-1", name: "Ana", applicationId: "a", jobTitle: "Puesto a" } },
        });
        expect(contacts).toHaveLength(1);
    });

    it("si el usuario quiere otro igual, lo guarda", async () => {
        await addContact("a", person());
        expect(await addContact("b", person(), true)).toEqual({ ok: true, data: { repeated: null } });
        expect(contacts.map(({ applicationId }) => applicationId)).toEqual(["a", "b"]);
    });

    it("dos clics guardan uno solo, tenga mail o no", async () => {
        await Promise.all([addContact("a", person()), addContact("a", person())]);
        const results = await Promise.all([addContact("a", person({ email: "" })), addContact("a", person({ email: "" }))]);
        expect(results).toEqual([{ ok: true, data: { repeated: null } }, { ok: true, data: { repeated: null } }]);
        expect(contacts).toHaveLength(2);
    });

    it("usar el que existe lo pasa a la otra postulación, solo entre las del perfil", async () => {
        await addContact("a", person());
        expect(await moveContact("contact-1", "b")).toEqual({ ok: true, data: undefined });
        expect(contacts[0].applicationId).toBe("b");
        expect(await moveContact("contact-1", "ajena")).toMatchObject({ ok: false, code: "NOT_FOUND" });
        mocks.findProfile.mockResolvedValue({ id: "profile-2" });
        expect(await moveContact("contact-1", "ajena")).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect(contacts[0].applicationId).toBe("b");
    });

    it("se editan y se borran, solo los del perfil", async () => {
        await addContact("a", person());
        expect(await editContact("contact-1", person({ email: null, role: "INTERVIEWER" }))).toEqual({ ok: true, data: { repeated: null } });
        expect(contacts[0]).toMatchObject({ email: null, role: "INTERVIEWER", applicationId: "a" });

        mocks.findProfile.mockResolvedValue({ id: "profile-2" });
        expect(await editContact("contact-1", person())).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect(await removeContact("contact-1")).toMatchObject({ ok: false, code: "NOT_FOUND" });
        mocks.findProfile.mockResolvedValue({ id: "profile-1" });
        expect(await removeContact("contact-1")).toEqual({ ok: true, data: undefined });
        expect(contacts).toEqual([]);
    });

    it("al editar también avisa si ese mail ya es de otro", async () => {
        await addContact("a", person());
        await addContact("b", person({ name: "Luis", email: "luis@acme.example" }));
        expect(await editContact("contact-2", person({ name: "Luis" }))).toMatchObject({ ok: true, data: { repeated: { id: "contact-1" } } });
        expect(contacts[1].email).toBe("luis@acme.example");
        expect(await editContact("contact-2", person({ name: "Luis" }), true)).toMatchObject({ ok: true, data: { repeated: null } });
        expect(contacts[1].email).toBe("ana@acme.example");
    });

    it("con 500 en el perfil no entra otro, y los de otro perfil no cuentan", async () => {
        const fill = (profileId: string) => {
            for (let index = 0; index < LIMITS.contactsPerProfile; index++) {
                contacts.push({ id: `${profileId}-${index}`, applicationId: null, profileId, name: `N${index}`, company: "X", email: null, role: "OTHER" });
            }
        };
        fill("profile-2");
        expect(await addContact("a", person())).toMatchObject({ ok: true });
        contacts = [];
        fill("profile-1");
        expect(await addContact("a", person())).toMatchObject({ ok: false, code: "LIMIT_REACHED" });
        expect(contacts).toHaveLength(LIMITS.contactsPerProfile);
    });

    it("un mail o un id inválidos no llegan a la base, y sin espacio no se guarda", async () => {
        expect(await addContact("a", person({ email: "ana" }))).toEqual({ ok: false, code: "INVALID_INPUT", message: "El mail del contacto no es válido." });
        for (const result of [await addContact({} as never, person()), await editContact({} as never, person()), await moveContact({} as never, "a"), await moveContact("x", {} as never), await removeContact({} as never)]) {
            expect(result).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(mocks.withProfileLock).not.toHaveBeenCalled();
        mocks.hasStorageFor.mockResolvedValue(false);
        expect(await addContact("a", person())).toMatchObject({ ok: false, code: "STORAGE_FULL" });
        expect(contacts).toEqual([]);
    });
});

describe("getApplicationPeople", () => {
    it("trae lo de las postulaciones pedidas y los contactos sueltos, solo del perfil", async () => {
        const row = { id: "i1", round: 1, startsAt: new Date(STARTS), timeZone: "UTC", durationMinutes: null, platform: null, meetingUrl: null, notes: null, outcome: null, applicationId: "a" };
        const contact = { id: "c1", company: "Acme", name: "Ana", email: null, role: "OTHER" };
        mocks.findInterviews.mockResolvedValue([row]);
        mocks.findContacts.mockResolvedValue([{ ...contact, applicationId: "a" }, { ...contact, id: "c2", applicationId: "b" }, { ...contact, id: "c3", applicationId: null }]);

        const { applicationId, ...item } = row;
        expect(await getApplicationPeople(["a", "b"])).toEqual({
            byApplication: {
                [applicationId]: { interviews: [{ ...item, startsAt: STARTS }], contacts: [{ ...contact, applicationId: "a" }] },
                b: { interviews: [], contacts: [{ ...contact, id: "c2", applicationId: "b" }] },
            },
            loose: [{ ...contact, id: "c3", applicationId: null }],
        });
        expect(mocks.findInterviews.mock.calls[0][0].where).toEqual({ profileId: "profile-1", applicationId: { in: ["a", "b"] } });
        expect(mocks.findContacts.mock.calls[0][0].where).toEqual({ profileId: "profile-1", OR: [{ applicationId: { in: ["a", "b"] } }, { applicationId: null }] });
    });

    it("sin sesión, o con una lista que no son ids, no lee nada", async () => {
        expect(await getApplicationPeople([{ not: "" }] as never)).toEqual({ byApplication: {}, loose: [] });
        mocks.auth.mockResolvedValue(null);
        expect(await getApplicationPeople(["a"])).toEqual({ byApplication: {}, loose: [] });
        expect(mocks.findInterviews).not.toHaveBeenCalled();
        expect(mocks.findContacts).not.toHaveBeenCalled();
    });
});
