import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
interface AppRow extends Row { id: string; profileId: string; status: string; appliedAt: Date | null; notes: string | null }
interface EventRow extends Row { id: string; applicationId: string; type: string; status: string | null; note: string | null; actor: string; occurredAt: Date; createdAt: Date }

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    findProfile: vi.fn(),
    revalidatePath: vi.fn(),
    withProfileLock: vi.fn(),
    hasStorageFor: vi.fn(),
    findFollowUps: vi.fn(),
    writeFollowUpDraft: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: mocks.auth }));
// El cliente global no sabe leer ni escribir postulaciones: todo tiene que ir por el `tx` del candado
vi.mock("@/lib/prisma", () => ({ default: { profile: { findUnique: mocks.findProfile } } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/profileLock", () => ({ withProfileLock: mocks.withProfileLock }));
vi.mock("@/lib/storageQuota", async (original) => ({ ...(await original<object>()), hasStorageFor: mocks.hasStorageFor }));
vi.mock("@/lib/applications/followUpQuery", () => ({ findFollowUps: mocks.findFollowUps }));

vi.mock("@/lib/applications/followUpMessage", () => ({ writeFollowUpDraft: mocks.writeFollowUpDraft }));

import { LIMITS } from "@/lib/validation";
import { closeWithoutReply, draftFollowUp, getFollowUps, recordFollowUp } from "./follow-up-actions";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

let apps: AppRow[];
let events: EventRow[];

/** Los filtros de Prisma que usan estas acciones: igualdad, `in` y `gt`. Cualquier otro falla el test. */
function matches(row: Row, where: Row): boolean {
    return Object.entries(where).every(([key, expected]) => {
        if (expected === null || typeof expected !== "object") return row[key] === expected;
        return Object.entries(expected).every(([op, value]) => {
            if (op === "in") return (value as unknown[]).includes(row[key]);
            if (op === "gt") return (row[key] as Date) > (value as Date);
            throw new Error(`Filtro sin simular: ${key}.${op}`);
        });
    });
}

const tx = {
    jobApplication: {
        findFirst: async ({ where }: { where: Row }) => apps.find((app) => matches(app, where)) ?? null,
        findMany: async ({ where }: { where: Row }) =>
            apps.filter((app) => matches(app, where)).map((app) => ({ ...app, events: events.filter((event) => event.applicationId === app.id) })),
        updateMany: async ({ where, data }: { where: Row; data: Row }) => {
            const found = apps.filter((app) => matches(app, where));
            found.forEach((app) => Object.assign(app, data));
            return { count: found.length };
        },
    },
    applicationEvent: {
        findFirst: async ({ where }: { where: Row }) => events.find((event) => matches(event, where)) ?? null,
        create: async ({ data }: { data: Partial<EventRow> }) => {
            addEvent({ ...data, occurredAt: data.occurredAt ?? new Date() });
        },
        update: async ({ where, data }: { where: { id: string }; data: Partial<EventRow> }) => {
            Object.assign(events.find((event) => event.id === where.id)!, data);
        },
    },
};

const addApp = (id: string, status: string, days: number, profileId = "profile-1") =>
    apps.push({ id, profileId, status, appliedAt: ago(days), notes: null });
const addEvent = (event: Partial<EventRow>) =>
    events.push({ id: `event-${events.length}`, applicationId: "a", type: "STATUS", status: null, note: null, actor: "USER", occurredAt: new Date(), createdAt: new Date(), ...event });
const statusOf = (id: string) => apps.find((app) => app.id === id)?.status;

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    apps = [];
    events = [];
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    mocks.findProfile.mockResolvedValue({ id: "profile-1" });
    mocks.hasStorageFor.mockResolvedValue(true);
    // Como el candado de verdad: dos llamadas del mismo perfil van una después de la otra
    let queue: Promise<unknown> = Promise.resolve();
    mocks.withProfileLock.mockImplementation((_profileId: string, fn: (client: typeof tx) => Promise<unknown>) => {
        const run = queue.then(() => fn(tx));
        queue = run.catch(() => undefined);
        return run;
    });
    return () => vi.useRealTimers();
});

describe("getFollowUps", () => {
    it("lee las del perfil de la sesión, y sin sesión ninguna", async () => {
        mocks.findFollowUps.mockResolvedValue([{ id: "a" }]);
        expect(await getFollowUps()).toEqual([{ id: "a" }]);
        expect(mocks.findFollowUps.mock.calls[0][0]).toBe("profile-1");

        mocks.auth.mockResolvedValue(null);
        expect(await getFollowUps()).toEqual([]);
        expect(mocks.findFollowUps).toHaveBeenCalledTimes(1);
    });
});

describe("draftFollowUp", () => {
    it("lo pide para el perfil de la sesión y no toca las listas: no cambió nada", async () => {
        const draft = { ok: true, data: { kind: "FIRST", subject: "s", body: "b", warnings: [] } };
        mocks.writeFollowUpDraft.mockResolvedValue(draft);

        expect(await draftFollowUp("a", "Europe/Madrid")).toEqual(draft);

        expect(mocks.writeFollowUpDraft).toHaveBeenCalledWith("profile-1", "a", "Europe/Madrid");
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it.each([
        ["NOT_DUE", 1],
        ["NOT_FOUND", 1],
        ["AI_SERVICE_UNAVAILABLE", 0],
        ["LIMIT_REACHED", 0],
    ])("con %s actualiza la lista %i veces: solo si la postulación ya había cambiado", async (code, times) => {
        mocks.writeFollowUpDraft.mockResolvedValue({ ok: false, code, message: "no" });
        expect(await draftFollowUp("a")).toMatchObject({ ok: false, code });
        expect(mocks.revalidatePath).toHaveBeenCalledTimes(times);
    });

    it("sin sesión o con un id que no es un texto no llega a pedirlo", async () => {
        expect(await draftFollowUp({ not: "" } as unknown as string)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        mocks.auth.mockResolvedValue(null);
        await expect(draftFollowUp("a")).rejects.toThrow("Unauthorized");
        expect(mocks.writeFollowUpDraft).not.toHaveBeenCalled();
    });
});

describe("recordFollowUp", () => {
    it.each(["APPLIED", "INTERVIEW"])("guarda el seguimiento de una %s sin cambiarle el estado", async (status) => {
        addApp("a", status, 9);

        expect(await recordFollowUp("a", "  Le escribí a Ana por mail ")).toEqual({ ok: true, data: undefined });

        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ applicationId: "a", type: "FOLLOW_UP", status: null, note: "Le escribí a Ana por mail", actor: "USER", occurredAt: NOW });
        expect(statusOf("a")).toBe(status);
        expect(mocks.withProfileLock.mock.calls[0][0]).toBe("profile-1");
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/queue");
    });

    it("sin nota, o con una en blanco, la guarda vacía", async () => {
        addApp("a", "APPLIED", 9);
        addApp("b", "APPLIED", 9);

        await recordFollowUp("a");
        await recordFollowUp("b", "   ");

        expect(events.map(({ note }) => note)).toEqual([null, null]);
    });

    it("dos clics seguidos guardan uno solo", async () => {
        addApp("a", "APPLIED", 9);

        const results = await Promise.all([recordFollowUp("a"), recordFollowUp("a")]);

        expect(results.every(({ ok }) => ok)).toBe(true);
        expect(events).toHaveLength(1);
    });

    it("el segundo clic con nota la deja en el que ya estaba, si no tenía ninguna", async () => {
        addApp("a", "APPLIED", 9);
        await recordFollowUp("a");
        vi.setSystemTime(NOW.getTime() + 60_000);

        expect(await recordFollowUp("a", "Le escribí a Ana")).toEqual({ ok: true, data: undefined });

        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ note: "Le escribí a Ana", occurredAt: NOW });
        expect(mocks.hasStorageFor).toHaveBeenCalledWith(tx, "profile-1", 17);
    });

    it("la nota que llega tarde también respeta el espacio de la cuenta", async () => {
        addApp("a", "APPLIED", 9);
        await recordFollowUp("a");
        mocks.hasStorageFor.mockResolvedValue(false);

        expect(await recordFollowUp("a", "Le escribí a Ana")).toMatchObject({ ok: false, code: "STORAGE_FULL" });
        expect(events.map(({ note }) => note)).toEqual([null]);
    });

    it("si ya tenía otra nota no la pisa, y avisa que la nueva no se guardó", async () => {
        addApp("a", "APPLIED", 9);
        await recordFollowUp("a", "Le escribí a Ana");
        mocks.revalidatePath.mockClear();

        expect(await recordFollowUp("a", "Le escribí a Luis")).toEqual({
            ok: false,
            code: "NOTE_NOT_SAVED",
            message: "Ya lo habías anotado hace un momento; la nota nueva no se guardó.",
        });
        expect(events.map(({ note }) => note)).toEqual(["Le escribí a Ana"]);
        // El seguimiento existe: la página se actualiza igual
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/queue");
    });

    it("repetir la misma nota, o no mandar ninguna, no es una nota perdida", async () => {
        addApp("a", "APPLIED", 9);
        for (const note of ["Le escribí a Ana", " Le escribí a Ana ", undefined, "  "]) {
            expect(await recordFollowUp("a", note)).toEqual({ ok: true, data: undefined });
        }
        expect(events.map(({ note }) => note)).toEqual(["Le escribí a Ana"]);
    });

    it("a los 10 minutos vuelve a guardar, y el de otra postulación no frena", async () => {
        addApp("a", "APPLIED", 9);
        addApp("b", "APPLIED", 9);
        addEvent({ applicationId: "a", type: "FOLLOW_UP", createdAt: new Date(NOW.getTime() - 10 * 60_000 + 1) });
        // Un cambio de estado recién anotado no es un seguimiento
        addEvent({ applicationId: "b", type: "STATUS", status: "APPLIED" });
        const count = (id: string) => events.filter((event) => event.applicationId === id && event.type === "FOLLOW_UP").length;

        await recordFollowUp("a");
        await recordFollowUp("b");
        expect([count("a"), count("b")]).toEqual([1, 1]);

        vi.setSystemTime(NOW.getTime() + 1);
        await recordFollowUp("a");
        expect(count("a")).toBe(2);
    });

    it("no toca la de otro perfil ni la que no está enviada", async () => {
        addApp("ajena", "APPLIED", 9, "profile-2");
        expect(await recordFollowUp("ajena")).toMatchObject({ ok: false, code: "NOT_FOUND" });

        for (const status of ["READY", "APPROVED", "NEEDS_USER", "SAVED", "SKIPPED", "REJECTED", "NO_RESPONSE"]) {
            addApp(status, status, 9);
            expect(await recordFollowUp(status), status).toMatchObject({ ok: false, code: "INVALID_STATUS" });
        }
        expect(events).toEqual([]);
    });

    it("si la postulación cambió en otra pestaña, el rechazo también actualiza la página", async () => {
        addApp("a", "REJECTED", 9);

        for (const id of ["borrada", "a"]) {
            mocks.revalidatePath.mockClear();
            expect((await recordFollowUp(id)).ok).toBe(false);
            expect(mocks.revalidatePath, id).toHaveBeenCalledWith("/user/queue");
        }
    });

    it("rechaza un id o una nota inválidos sin tocar la base", async () => {
        for (const id of [undefined, null, "", 7, { not: "" }, "x".repeat(65)]) {
            expect(await recordFollowUp(id as never)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        for (const note of ["x".repeat(LIMITS.followUpNote + 1), 7, { set: "" }]) {
            expect(await recordFollowUp("a", note as never)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(mocks.withProfileLock).not.toHaveBeenCalled();
    });

    it("la nota cuenta para el espacio de la cuenta", async () => {
        addApp("a", "APPLIED", 9);
        mocks.hasStorageFor.mockResolvedValue(false);

        expect(await recordFollowUp("a", "ñu")).toMatchObject({ ok: false, code: "STORAGE_FULL" });

        expect(mocks.hasStorageFor).toHaveBeenCalledWith(tx, "profile-1", 3);
        expect(events).toEqual([]);
    });

    it("sin sesión no guarda nada", async () => {
        mocks.auth.mockResolvedValue(null);
        await expect(recordFollowUp("a")).rejects.toThrow("Unauthorized");
        expect(mocks.withProfileLock).not.toHaveBeenCalled();
    });
});

describe("closeWithoutReply", () => {
    it("cierra las pedidas con más de 60 días sin movimiento, y lo anota en el historial", async () => {
        addApp("a", "APPLIED", 90);
        addApp("b", "APPLIED", 61);
        addApp("no-tildada", "APPLIED", 90);
        addEvent({ applicationId: "a", type: "FOLLOW_UP", occurredAt: ago(70) });

        expect(await closeWithoutReply(["a", "b", "a"])).toEqual({ ok: true, data: { closed: 2 } });

        expect([statusOf("a"), statusOf("b"), statusOf("no-tildada")]).toEqual(["NO_RESPONSE", "NO_RESPONSE", "APPLIED"]);
        // La fecha de envío no se pierde
        expect(apps[0].appliedAt).toEqual(ago(90));
        const closing = events.filter((event) => event.status === "NO_RESPONSE");
        expect(closing.map(({ applicationId, type, actor }) => [applicationId, type, actor])).toEqual([["a", "STATUS", "USER"], ["b", "STATUS", "USER"]]);
        expect(mocks.withProfileLock.mock.calls[0][0]).toBe("profile-1");
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/queue");
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/dashboard");
    });

    it.each([
        ["una respuesta", { type: "REPLY" }],
        ["una entrevista", { type: "STATUS", status: "INTERVIEW" }],
        ["un seguimiento", { type: "FOLLOW_UP" }],
    ])("no cierra una con %s de los últimos 60 días", async (_, event) => {
        addApp("a", "APPLIED", 90);
        addApp("b", "APPLIED", 90);
        addEvent({ applicationId: "a", occurredAt: ago(59), ...event });

        expect(await closeWithoutReply(["a", "b"])).toEqual({ ok: true, data: { closed: 1 } });

        expect([statusOf("a"), statusOf("b")]).toEqual(["APPLIED", "NO_RESPONSE"]);
        expect(events.filter(({ status }) => status === "NO_RESPONSE").map(({ applicationId }) => applicationId)).toEqual(["b"]);
    });

    it("no cierra una enviada hace 60 días o menos, en otro estado o de otro perfil", async () => {
        addApp("reciente", "APPLIED", 60);
        addApp("entrevista", "INTERVIEW", 90);
        addApp("rechazada", "REJECTED", 90);
        addApp("ajena", "APPLIED", 90, "profile-2");
        const before = apps.map(({ status }) => status);

        expect(await closeWithoutReply(["reciente", "entrevista", "rechazada", "ajena"])).toEqual({ ok: true, data: { closed: 0 } });

        expect(apps.map(({ status }) => status)).toEqual(before);
        expect(events).toEqual([]);
    });

    it("si pasa a entrevista entre la lectura y la escritura, no la cierra ni anota nada", async () => {
        addApp("a", "APPLIED", 90);
        const read = tx.jobApplication.findMany;
        vi.spyOn(tx.jobApplication, "findMany").mockImplementationOnce(async (args) => {
            const found = await read(args);
            apps[0].status = "INTERVIEW";
            return found;
        });

        expect(await closeWithoutReply(["a"])).toEqual({ ok: true, data: { closed: 0 } });

        expect(statusOf("a")).toBe("INTERVIEW");
        expect(events).toEqual([]);
    });

    describe("con muchas", () => {
        const ids = Array.from({ length: 60 }, (_, index) => `id-${index}`);
        const closedIds = () => apps.filter(({ status }) => status === "NO_RESPONSE").map(({ id }) => id);
        /** El candado de verdad, salvo en la tanda `failing` (desde 1), que no llega a escribir. */
        const failBatch = (failing: number) => {
            const lock = mocks.withProfileLock.getMockImplementation()!;
            let batch = 0;
            mocks.withProfileLock.mockImplementation((...args: unknown[]) => (++batch === failing ? Promise.reject(new Error("tiempo agotado")) : lock(...args)));
        };
        beforeEach(() => {
            ids.forEach((id) => addApp(id, "APPLIED", 90));
            const silenced = vi.spyOn(console, "error").mockImplementation(() => {});
            return () => silenced.mockRestore();
        });

        it("cierra en tandas de 25, cada una con su candado", async () => {
            const read = vi.spyOn(tx.jobApplication, "findMany");

            expect(await closeWithoutReply(ids)).toEqual({ ok: true, data: { closed: 60 } });

            expect(mocks.withProfileLock).toHaveBeenCalledTimes(3);
            expect(read.mock.calls.map(([{ where }]) => (where.id as { in: string[] }).in.length)).toEqual([25, 25, 10]);
            expect(closedIds()).toEqual(ids);
            read.mockRestore();
        });

        it("si falla una del medio, las anteriores quedan cerradas y dice cuántas fueron", async () => {
            failBatch(2);

            expect(await closeWithoutReply(ids)).toEqual({ ok: true, data: { closed: 25, interrupted: true } });

            expect(closedIds()).toEqual(ids.slice(0, 25));
            expect(events.map(({ applicationId }) => applicationId)).toEqual(ids.slice(0, 25));
            // No insiste con las que faltan, y la página muestra lo que sí se cerró
            expect(mocks.withProfileLock).toHaveBeenCalledTimes(2);
            expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/queue");
        });

        it("si no se cerró ninguna, falla", async () => {
            failBatch(1);

            await expect(closeWithoutReply(ids)).rejects.toThrow("tiempo agotado");
            expect(closedIds()).toEqual([]);
        });
    });

    it("rechaza una lista inválida o más larga que lo que se muestra", async () => {
        for (const ids of [undefined, [], "a", [7], [{ not: "" }], Array.from({ length: 201 }, (_, index) => `id-${index}`)]) {
            expect(await closeWithoutReply(ids as never)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(mocks.withProfileLock).not.toHaveBeenCalled();
    });

    it("sin sesión no cierra nada", async () => {
        mocks.auth.mockResolvedValue(null);
        await expect(closeWithoutReply(["a"])).rejects.toThrow("Unauthorized");
        expect(mocks.withProfileLock).not.toHaveBeenCalled();
    });
});
