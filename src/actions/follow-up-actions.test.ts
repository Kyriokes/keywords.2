import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
interface AppRow extends Row { id: string; profileId: string; status: string; date: Date; appliedAt: Date | null; notes: string | null }
interface EventRow extends Row { id: string; applicationId: string; type: string; status: string | null; note: string | null; actor: string; occurredAt: Date; createdAt: Date }

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    findProfile: vi.fn(),
    revalidatePath: vi.fn(),
    withProfileLock: vi.fn(),
    hasStorageFor: vi.fn(),
    findFollowUps: vi.fn(),
    findReplyCandidates: vi.fn(),
    hasReplyCandidates: vi.fn(),
    writeFollowUpDraft: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: mocks.auth }));
// El cliente global no sabe leer ni escribir postulaciones: todo tiene que ir por el `tx` del candado
vi.mock("@/lib/prisma", () => ({ default: { profile: { findUnique: mocks.findProfile } } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/profileLock", () => ({ withProfileLock: mocks.withProfileLock }));
vi.mock("@/lib/storageQuota", async (original) => ({ ...(await original<object>()), hasStorageFor: mocks.hasStorageFor }));
vi.mock("@/lib/applications/followUpQuery", () => ({
    findFollowUps: mocks.findFollowUps,
    findReplyCandidates: mocks.findReplyCandidates,
    hasReplyCandidates: mocks.hasReplyCandidates,
}));

vi.mock("@/lib/applications/followUpMessage", () => ({ writeFollowUpDraft: mocks.writeFollowUpDraft }));

import { LIMITS } from "@/lib/validation";
import { followUpState } from "@/lib/applications/followUp";
import { reachedInterview } from "@/lib/applications/events";
import { buildFunnel } from "@/lib/stats/searchStats";
import { canPasteReply, closeWithoutReply, draftFollowUp, getFollowUps, getReplyCandidates, recordFollowUp, recordReply, undoReply } from "./follow-up-actions";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

let apps: AppRow[];
let events: EventRow[];
let interviews: { applicationId: string; createdAt: Date; startsAt?: Date }[];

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
        findFirst: async ({ where }: { where: Row }) => {
            const app = apps.find((row) => matches(row, where));
            return app ? { ...app, events: historyOf(app.id), interviews: interviews.filter(({ applicationId }) => applicationId === app.id) } : null;
        },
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
            const id = `event-${events.length}`;
            addEvent({ ...data, id, occurredAt: data.occurredAt ?? new Date() });
            return { id };
        },
        deleteMany: async ({ where }: { where: Row }) => {
            const kept = events.filter((event) => !matches(event, where));
            const count = events.length - kept.length;
            events = kept;
            return { count };
        },
        update: async ({ where, data }: { where: { id: string }; data: Partial<EventRow> }) => {
            Object.assign(events.find((event) => event.id === where.id)!, data);
        },
    },
};

const addApp = (id: string, status: string, days: number, profileId = "profile-1") =>
    apps.push({ id, profileId, status, date: ago(days), appliedAt: ago(days), notes: null });
const addEvent = (event: Partial<EventRow>) =>
    events.push({ id: `event-${events.length}`, applicationId: "a", type: "STATUS", status: null, note: null, actor: "USER", occurredAt: new Date(), createdAt: new Date(), ...event });
/** El historial en el orden de EVENT_ORDER. */
const historyOf = (id: string) =>
    events.filter((event) => event.applicationId === id).sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.createdAt.getTime() - b.createdAt.getTime());
const statusOf = (id: string) => apps.find((app) => app.id === id)?.status;

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    apps = [];
    events = [];
    interviews = [];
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

    describe("con algo de la empresa entre los dos", () => {
        const sent = () => events.filter(({ type }) => type === "FOLLOW_UP").map(({ note }) => note);

        it.each(["OTHER", "INTERVIEW"] as const)("seguimiento, respuesta (%s) y seguimiento: se anotan los dos, cada uno con su nota", async (reply) => {
            addApp("a", "APPLIED", 9);
            await recordFollowUp("a", "Pregunté cómo seguía");
            vi.setSystemTime(NOW.getTime() + 60_000);
            await recordReply("a", reply);
            vi.setSystemTime(NOW.getTime() + 120_000);

            expect(await recordFollowUp("a", "Les contesté")).toEqual({ ok: true, data: undefined });
            expect(sent()).toEqual(["Pregunté cómo seguía", "Les contesté"]);
            // Y el siguiente clic vuelve a ser el mismo
            await recordFollowUp("a");
            expect(sent()).toHaveLength(2);
        });

        it("también si solo cambió el estado, pero no por lo que pasó antes del primero", async () => {
            addApp("a", "INTERVIEW", 9);
            addEvent({ type: "REPLY", createdAt: new Date(NOW.getTime() - 60_000) });
            await recordFollowUp("a");
            await recordFollowUp("a");
            expect(sent()).toHaveLength(1);

            vi.setSystemTime(NOW.getTime() + 60_000);
            addEvent({ status: "INTERVIEW" });
            vi.setSystemTime(NOW.getTime() + 120_000);
            await recordFollowUp("a");
            expect(sent()).toHaveLength(2);
        });

        it("si la respuesta se deshizo, es otra vez el mismo clic", async () => {
            addApp("a", "APPLIED", 9);
            await recordFollowUp("a");
            vi.setSystemTime(NOW.getTime() + 60_000);
            const saved = await recordReply("a", "OTHER");
            if (!saved.ok) throw new Error(saved.message);
            await undoReply("a", saved.data.replyId);
            await recordFollowUp("a");
            expect(sent()).toHaveLength(1);
        });
    });

    it("sin la fecha de envío guardada, una entrevista por delante también frena", async () => {
        addApp("a", "INTERVIEW", 9);
        apps[0].appliedAt = null;
        interviews.push({ applicationId: "a", createdAt: ago(1), startsAt: ago(-1) });
        expect(await recordFollowUp("a")).toMatchObject({ ok: false, code: "NOT_DUE" });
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

    it("con la entrevista por delante no anota nada; cuando ya fue, sí", async () => {
        addApp("a", "INTERVIEW", 9);
        addEvent({ status: "INTERVIEW", occurredAt: ago(2), createdAt: ago(2) });
        interviews.push({ applicationId: "a", createdAt: ago(2), startsAt: ago(-1) });
        expect(await recordFollowUp("a")).toMatchObject({ ok: false, code: "NOT_DUE" });
        expect(events).toHaveLength(1);

        interviews[0].startsAt = ago(0.1);
        expect(await recordFollowUp("a")).toEqual({ ok: true, data: undefined });
        expect(events).toHaveLength(2);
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

    it("sin la fecha de envío guardada cuenta desde la de carga", async () => {
        addApp("vieja", "APPLIED", 61);
        addApp("reciente", "APPLIED", 10);
        for (const app of apps) app.appliedAt = null;
        expect(await closeWithoutReply(["vieja", "reciente"])).toMatchObject({ ok: true, data: { closed: 1 } });
        expect([statusOf("vieja"), statusOf("reciente")]).toEqual(["NO_RESPONSE", "APPLIED"]);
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

describe("las postulaciones para elegir", () => {
    it("son las del perfil de la sesión, y sin sesión ninguna", async () => {
        mocks.findReplyCandidates.mockResolvedValue([{ id: "a" }]);
        mocks.hasReplyCandidates.mockResolvedValue(true);
        expect(await getReplyCandidates()).toEqual([{ id: "a" }]);
        expect(await canPasteReply()).toBe(true);
        expect(mocks.findReplyCandidates).toHaveBeenCalledWith("profile-1");
        expect(mocks.hasReplyCandidates).toHaveBeenCalledWith("profile-1");

        mocks.auth.mockResolvedValue(null);
        await expect(getReplyCandidates()).rejects.toThrow("Unauthorized");
        expect(await canPasteReply()).toBe(false);
    });
});

describe("recordReply", () => {
    const REPLY = { type: "REPLY", status: null, actor: "USER" };
    /** Lo que se anotó, sin lo que ya estaba. */
    const recorded = (id = "a") => historyOf(id).filter((event) => event.createdAt.getTime() >= NOW.getTime()).map(({ type, status, note }) => ({ type, status, note }));
    const state = (id = "a") => {
        const { status, appliedAt } = apps.find((app) => app.id === id)!;
        return followUpState({ status, appliedAt, events: historyOf(id).map((event) => ({ ...event, approximate: false })) }, new Date());
    };
    const past = (type: string, days: number, status: string | null = null) => addEvent({ type, status, occurredAt: ago(days), createdAt: ago(days) });

    it.each([
        ["APPLIED", "REJECTION", "REJECTED"],
        ["INTERVIEW", "REJECTION", "REJECTED"],
        ["NO_RESPONSE", "REJECTION", "REJECTED"],
        ["APPLIED", "INTERVIEW", "INTERVIEW"],
        ["NO_RESPONSE", "INTERVIEW", "INTERVIEW"],
    ] as const)("una %s con %s pasa a %s, con la respuesta y el paso en el historial", async (from, reply, to) => {
        addApp("a", from, 20);

        expect(await recordReply("a", reply, "  Lamentamos informarte ")).toEqual({ ok: true, data: { status: to, replyId: expect.any(String), alreadySaved: false, canUndo: true } });

        expect(statusOf("a")).toBe(to);
        expect(apps[0].appliedAt).toEqual(ago(20));
        expect(recorded().filter((event) => event.type === "REPLY")).toHaveLength(1);
        expect(recorded()).toContainEqual({ type: "REPLY", status: null, note: "Lamentamos informarte" });
        expect(recorded()).toContainEqual({ type: "STATUS", status: to, note: null });
        expect(mocks.withProfileLock.mock.calls[0][0]).toBe("profile-1");
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/queue");
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/dashboard");
    });

    it.each([
        ["APPLIED", "OFFER"], ["APPLIED", "ACTION"], ["APPLIED", "OTHER"],
        ["INTERVIEW", "OFFER"], ["INTERVIEW", "ACTION"], ["INTERVIEW", "OTHER"], ["INTERVIEW", "INTERVIEW"],
    ] as const)("una %s con %s sigue igual: solo queda la respuesta", async (status, reply) => {
        addApp("a", status, 20);

        expect(await recordReply("a", reply)).toEqual({ ok: true, data: { status, replyId: expect.any(String), alreadySaved: false, canUndo: true } });

        expect(statusOf("a")).toBe(status);
        expect(recorded()).toEqual([{ type: "REPLY", status: null, note: null }]);
        expect(events[0]).toMatchObject(REPLY);
    });

    describe.each(["OFFER", "ACTION", "OTHER"] as const)("%s tarde, en una \"Sin respuesta\"", (reply) => {
        it("la reabre como enviada, y lo último es la respuesta", async () => {
            addApp("a", "NO_RESPONSE", 90);
            past("STATUS", 90, "APPLIED");
            past("STATUS", 5, "NO_RESPONSE");

            expect(await recordReply("a", reply, "Hola")).toEqual({ ok: true, data: { status: "APPLIED", replyId: expect.any(String), alreadySaved: false, canUndo: true } });

            expect(recorded()).toEqual([{ type: "STATUS", status: "APPLIED", note: null }, { type: "REPLY", status: null, note: "Hola" }]);
            expect(state()).toMatchObject({ lastFact: "REPLY", count: 0 });
        });

        it("con una entrevista previa vuelve a entrevista: no se pierde de las estadísticas", async () => {
            addApp("a", "NO_RESPONSE", 90);
            past("STATUS", 90, "APPLIED");
            past("STATUS", 60, "INTERVIEW");
            past("STATUS", 5, "NO_RESPONSE");

            expect(await recordReply("a", reply)).toEqual({ ok: true, data: { status: "INTERVIEW", replyId: expect.any(String), alreadySaved: false, canUndo: true } });

            expect(reachedInterview({ status: apps[0].status, events: historyOf("a") })).toBe(true);
            // Toca contestar, no agradecer una entrevista que fue hace dos meses
            expect(state()).toMatchObject({ lastFact: "REPLY", count: 0 });
        });
    });

    it("con una entrevista nueva, lo último es la entrevista", async () => {
        addApp("a", "APPLIED", 9);
        await recordReply("a", "INTERVIEW");
        expect(state()).toMatchObject({ lastFact: "INTERVIEW", count: 0 });
    });

    it("dos clics seguidos guardan una sola, también si el primero ya la rechazó", async () => {
        addApp("a", "APPLIED", 9);
        addApp("b", "NO_RESPONSE", 90);
        addApp("c", "INTERVIEW", 9);

        for (const [id, reply] of [["a", "REJECTION"], ["b", "ACTION"], ["c", "OTHER"]] as const) {
            const results = await Promise.all([recordReply(id, reply, "Hola"), recordReply(id, reply, "Hola")]);
            // De un pedido u otra respuesta no queda anotado el tipo: solo se sabe que ya había una igual
            const [first, second] = results.map((result) => (result.ok ? result.data : null));
            expect(first, id).toMatchObject({ alreadySaved: false });
            expect(second, id).toEqual({ ...first, alreadySaved: reply !== "REJECTION" });
            expect(historyOf(id).filter((event) => event.type === "REPLY"), id).toHaveLength(1);
        }
    });

    it("otro tipo u otro resumen no es el mismo clic: queda anotado aparte", async () => {
        addApp("a", "APPLIED", 9);
        await recordReply("a", "OTHER", "Hola");
        vi.setSystemTime(NOW.getTime() + 60_000);

        await recordReply("a", "OTHER", "Hola de nuevo");
        expect(await recordReply("a", "REJECTION", "Hola de nuevo")).toMatchObject({ ok: true, data: { status: "REJECTED" } });

        expect(historyOf("a").filter((event) => event.type === "REPLY").map(({ note }) => note)).toEqual(["Hola", "Hola de nuevo", "Hola de nuevo"]);
    });

    describe("con el mismo resumen pero de otro tipo", () => {
        const replies = () => historyOf("a").filter((event) => event.type === "REPLY").length;

        it.each(["OFFER", "ACTION", "OTHER"] as const)("una entrevista y después %s: se guardan las dos", async (reply) => {
            addApp("a", "APPLIED", 9);
            const first = await recordReply("a", "INTERVIEW", "Hola");
            vi.setSystemTime(NOW.getTime() + 60_000);
            const second = await recordReply("a", reply, "Hola");
            expect(second).toMatchObject({ ok: true, data: { status: "INTERVIEW", alreadySaved: false } });
            expect(second.ok && second.data.replyId).not.toBe(first.ok && first.data.replyId);
            expect(replies()).toBe(2);
        });

        it("la misma entrevista otra vez es el mismo clic", async () => {
            addApp("a", "APPLIED", 9);
            const first = await recordReply("a", "INTERVIEW", "Hola");
            expect(await recordReply("a", "INTERVIEW", "Hola")).toEqual(first);
            expect(replies()).toBe(1);
        });

        it("si reabrió la postulación no fue una entrevista: la entrevista se guarda aparte", async () => {
            addApp("a", "NO_RESPONSE", 90);
            past("STATUS", 90, "APPLIED");
            past("STATUS", 60, "INTERVIEW");
            past("STATUS", 5, "NO_RESPONSE");
            await recordReply("a", "OFFER", "Hola");
            expect(await recordReply("a", "INTERVIEW", "Hola")).toMatchObject({ ok: true, data: { alreadySaved: false } });
            expect(replies()).toBe(2);
        });

        it("una oferta y después un pedido: no se sabe si es la misma, y avisa que ya había una igual", async () => {
            addApp("a", "APPLIED", 9);
            const first = await recordReply("a", "OFFER", "Hola");
            expect(await recordReply("a", "ACTION", "Hola")).toMatchObject({ ok: true, data: { replyId: first.ok && first.data.replyId, alreadySaved: true } });
            expect(replies()).toBe(1);
        });

        /** La misma, un segundo después: con el reloj quieto todo parecería parte de la primera. */
        const later = (reply: "INTERVIEW" | "OFFER") => {
            vi.setSystemTime(Date.now() + 1000);
            return recordReply("a", reply, "Hola");
        };

        it("entre varias iguales vale la que seguro es de ese tipo, y sin \"Deshacer\" si ya no es lo último", async () => {
            addApp("a", "APPLIED", 9);
            const interview = await recordReply("a", "INTERVIEW", "Hola");
            const offer = await later("OFFER");
            expect(await later("INTERVIEW")).toMatchObject({
                ok: true,
                data: { replyId: interview.ok && interview.data.replyId, alreadySaved: false, canUndo: false },
            });
            expect(await later("OFFER")).toMatchObject({
                ok: true,
                data: { replyId: offer.ok && offer.data.replyId, alreadySaved: true, canUndo: true },
            });
            expect(replies()).toBe(2);
        });

        it("repetida cuando ya la pasaron a guardada: no ofrece \"Deshacer\", que no se podría", async () => {
            addApp("a", "APPLIED", 9);
            await recordReply("a", "OFFER", "Hola");
            apps[0].status = "SAVED";
            const again = await later("OFFER");
            expect(again).toMatchObject({ ok: true, data: { canUndo: false } });
            expect(await undoReply("a", again.ok ? again.data.replyId : "")).toMatchObject({ ok: false });
        });

        it("oferta, entrevista y otra vez oferta: avisa, sin ofrecer deshacer la primera", async () => {
            addApp("a", "APPLIED", 9);
            const first = await recordReply("a", "OFFER", "Hola");
            await later("INTERVIEW");
            const again = await later("OFFER");
            expect(again).toMatchObject({ ok: true, data: { replyId: first.ok && first.data.replyId, alreadySaved: true, canUndo: false } });
            expect(replies()).toBe(2);
        });

        it("rechazada a mano después de otra respuesta: no la da por anotada", async () => {
            addApp("a", "APPLIED", 9);
            await recordReply("a", "ACTION", "Hola");
            apps[0].status = "REJECTED";
            addEvent({ status: "REJECTED", occurredAt: new Date(NOW.getTime() + 60_000) });
            vi.setSystemTime(NOW.getTime() + 120_000);
            expect(await recordReply("a", "REJECTION", "Hola")).toMatchObject({ ok: false, code: "INVALID_STATUS" });
            expect(replies()).toBe(1);
        });
    });

    describe("si el historial no llega hasta el estado actual, primero lo completa", () => {
        const steps = () => historyOf("a").filter((event) => event.type === "STATUS").map(({ status, actor, approximate, occurredAt }) => ({ status, actor, approximate, occurredAt }));

        it("sin historial: desde que se envió", async () => {
            addApp("a", "APPLIED", 9);
            await recordReply("a", "REJECTION");
            expect(steps()).toEqual([
                { status: "APPLIED", actor: "SYSTEM", approximate: true, occurredAt: ago(9) },
                { status: "REJECTED", actor: "USER", approximate: false, occurredAt: NOW },
            ]);
        });

        it("con el último paso en otro estado: después de ese paso", async () => {
            addApp("a", "INTERVIEW", 20);
            past("STATUS", 20, "APPLIED");
            past("FOLLOW_UP", 3);
            await recordReply("a", "REJECTION");
            expect(steps().map(({ status, actor }) => `${status} ${actor}`)).toEqual(["APPLIED USER", "INTERVIEW SYSTEM", "REJECTED USER"]);
            expect(reachedInterview({ status: apps[0].status, events: historyOf("a") })).toBe(true);
        });

        it("con el envío cargado para más tarde hoy, o sin fecha, igual queda antes del paso nuevo", async () => {
            for (const appliedAt of [new Date(NOW.getTime() + 3_600_000), null]) {
                apps = [];
                events = [];
                addApp("a", "APPLIED", 0);
                apps[0].appliedAt = appliedAt;
                await recordReply("a", "INTERVIEW");
                expect(steps().map(({ status }) => status)).toEqual(["APPLIED", "INTERVIEW"]);
            }
        });

        it("completo, o si el estado no cambia, no agrega nada", async () => {
            addApp("a", "APPLIED", 9);
            await recordReply("a", "ACTION");
            expect(steps()).toEqual([]);
            events = [];
            past("STATUS", 9, "APPLIED");
            await recordReply("a", "REJECTION");
            expect(steps().map(({ status }) => status)).toEqual(["APPLIED", "REJECTED"]);
        });
    });

    it("a los 10 minutos es otra respuesta, y un seguimiento recién anotado no la frena", async () => {
        addApp("a", "APPLIED", 9);
        addEvent({ applicationId: "a", type: "REPLY", createdAt: new Date(NOW.getTime() - 10 * 60_000) });
        addEvent({ applicationId: "a", type: "FOLLOW_UP" });
        await recordReply("a", "OTHER");
        expect(events.filter(({ type }) => type === "REPLY")).toHaveLength(2);
        // La misma, hace un momento, sigue siendo el mismo clic
        await recordReply("a", "OTHER");
        expect(events.filter(({ type }) => type === "REPLY")).toHaveLength(2);
    });

    it("no toca la de otro perfil ni una que no espera respuesta", async () => {
        addApp("ajena", "APPLIED", 9, "profile-2");
        expect(await recordReply("ajena", "REJECTION")).toMatchObject({ ok: false, code: "NOT_FOUND" });
        for (const status of ["READY", "APPROVED", "NEEDS_USER", "SAVED", "SKIPPED", "REJECTED"]) {
            addApp(status, status, 9);
            for (const reply of ["REJECTION", "INTERVIEW", "OTHER"] as const) {
                expect(await recordReply(status, reply), status).toMatchObject({ ok: false, code: "INVALID_STATUS" });
            }
            expect(statusOf(status)).toBe(status);
        }
        expect(events).toEqual([]);
        // El rechazo también actualiza la página: la lista que veía el usuario quedó vieja
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/queue");
    });

    it("una recién rechazada no se cambia a otra cosa por acá", async () => {
        addApp("a", "APPLIED", 9);
        await recordReply("a", "REJECTION");
        expect(await recordReply("a", "INTERVIEW")).toMatchObject({ ok: false, code: "INVALID_STATUS" });
        expect(statusOf("a")).toBe("REJECTED");
    });

    it("si cambia entre la lectura y la escritura, no guarda nada", async () => {
        addApp("a", "APPLIED", 9);
        const read = tx.jobApplication.findFirst;
        vi.spyOn(tx.jobApplication, "findFirst").mockImplementationOnce(async (args) => {
            const found = await read(args);
            apps[0].status = "SAVED";
            return found;
        });
        expect(await recordReply("a", "REJECTION", "Hola")).toMatchObject({ ok: false, code: "CONFLICT" });
        expect(statusOf("a")).toBe("SAVED");
        expect(events).toEqual([]);
    });

    it("el resumen cuenta para el espacio de la cuenta: si no entra, tampoco cambia el estado", async () => {
        addApp("a", "APPLIED", 9);
        mocks.hasStorageFor.mockResolvedValue(false);
        expect(await recordReply("a", "REJECTION", "ñu")).toMatchObject({ ok: false, code: "STORAGE_FULL" });
        expect(mocks.hasStorageFor).toHaveBeenCalledWith(tx, "profile-1", 3);
        expect(statusOf("a")).toBe("APPLIED");
        expect(events).toEqual([]);
    });

    it("un acuse no se guarda, y un tipo, un id o un resumen inválidos tampoco", async () => {
        addApp("a", "APPLIED", 9);
        for (const reply of ["RECEIPT", "UNKNOWN", "REJECTED", "", undefined, { not: "" }]) {
            expect(await recordReply("a", reply as never)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        for (const id of [undefined, "", 7, "x".repeat(65)]) expect(await recordReply(id as never, "OTHER")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        for (const note of ["x".repeat(LIMITS.followUpNote + 1), 7]) expect(await recordReply("a", "OTHER", note as never)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(mocks.withProfileLock).not.toHaveBeenCalled();
    });

    it("sin sesión no guarda nada", async () => {
        mocks.auth.mockResolvedValue(null);
        await expect(recordReply("a", "OTHER")).rejects.toThrow("Unauthorized");
        expect(mocks.withProfileLock).not.toHaveBeenCalled();
    });
});

describe("undoReply", () => {
    const step = (status: string, days: number) => addEvent({ status, occurredAt: ago(days), createdAt: ago(days) });
    const record = async (reply: Parameters<typeof recordReply>[1], note?: string) => {
        const result = await recordReply("a", reply, note);
        if (!result.ok) throw new Error(result.message);
        return result.data.replyId;
    };
    const later = (ms: number) => vi.setSystemTime(NOW.getTime() + ms);

    it.each([
        ["APPLIED", "REJECTION", ["APPLIED"]],
        ["INTERVIEW", "REJECTION", ["APPLIED", "INTERVIEW"]],
        ["APPLIED", "INTERVIEW", ["APPLIED"]],
        ["APPLIED", "ACTION", ["APPLIED"]],
        ["NO_RESPONSE", "OFFER", ["APPLIED", "NO_RESPONSE"]],
        ["NO_RESPONSE", "OTHER", ["APPLIED", "INTERVIEW", "NO_RESPONSE"]],
        ["NO_RESPONSE", "REJECTION", ["APPLIED", "INTERVIEW", "NO_RESPONSE"]],
    ] as const)("una %s con %s vuelve a quedar como estaba, también en las estadísticas", async (status, reply, steps) => {
        addApp("a", status, 90);
        steps.forEach((name, index) => step(name, 90 - index * 20));
        const snapshot = () => {
            const row = { status: apps[0].status, events: historyOf("a") };
            const funnel = buildFunnel([], [{ source: null, company: null, ...row }]);
            return structuredClone({ app: apps[0], events: historyOf("a"), reached: reachedInterview(row), funnel });
        };
        const before = snapshot();

        const replyId = await record(reply, "Resumen");
        later(9 * 60_000);
        mocks.revalidatePath.mockClear();
        expect(await undoReply("a", replyId)).toEqual({ ok: true, data: undefined });

        expect(snapshot()).toEqual(before);
        expect(mocks.withProfileLock).toHaveBeenLastCalledWith("profile-1", expect.any(Function));
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/queue");
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/dashboard");
    });

    it.each(["APPLIED", "INTERVIEW", "NO_RESPONSE"])("con el historial incompleto vuelve a su estado: %s", async (status) => {
        addApp("a", status, 9);
        if (status !== "APPLIED") step("APPLIED", 9);
        await undoReply("a", await record("REJECTION"));
        expect(statusOf("a")).toBe(status);
        expect(historyOf("a").at(-1)).toMatchObject({ type: "STATUS", status });
    });

    it("se puede anotar bien después de deshacer", async () => {
        addApp("a", "APPLIED", 9);
        step("APPLIED", 9);
        await undoReply("a", await record("REJECTION", "Hola"));
        await record("INTERVIEW", "Hola");
        expect(statusOf("a")).toBe("INTERVIEW");
        expect(events.map(({ type, status }) => status ?? type)).toEqual(["APPLIED", "INTERVIEW", "REPLY"]);
    });

    const refuses = async (replyId: string, message: RegExp) => {
        const before = structuredClone({ apps, events });
        const result = await undoReply("a", replyId);
        expect(result).toMatchObject({ ok: false });
        expect(result.ok ? "" : result.message).toMatch(message);
        expect({ apps, events }).toEqual(before);
    };

    it("a los 10 minutos ya no", async () => {
        addApp("a", "APPLIED", 9);
        const replyId = await record("REJECTION");
        later(10 * 60_000);
        await refuses(replyId, /10 minutos/);
    });

    it("si después pasó otra cosa, tampoco", async () => {
        addApp("a", "APPLIED", 9);
        const replyId = await record("ACTION");
        later(60_000);
        addEvent({ type: "FOLLOW_UP" });
        await refuses(replyId, /cambió/);
        events.pop();
        addEvent({ status: "INTERVIEW" });
        apps[0].status = "INTERVIEW";
        await refuses(replyId, /cambió/);
        events.pop();
        // Guardada: no deja paso en el historial
        apps[0].status = "SAVED";
        await refuses(replyId, /cambió/);
    });

    describe("con una entrevista cargada", () => {
        const load = (createdAt = new Date()) => void interviews.push({ applicationId: "a", createdAt });

        it.each(["APPLIED", "NO_RESPONSE", "INTERVIEW"])("después de la respuesta, no vuelve a %s sin que el usuario lo sepa: dice qué hacer", async (status) => {
            addApp("a", status, 9);
            step(status, 9);
            const replyId = await record("INTERVIEW");
            later(60_000);
            load();
            mocks.revalidatePath.mockClear();
            await refuses(replyId, /Cargaste una entrevista después.*borrala/);
            // Con código propio: el aviso se queda, para deshacer después de borrarla. Y se ve la entrevista, si la cargó en otra pestaña
            expect(await undoReply("a", replyId)).toMatchObject({ code: "INTERVIEW_LOADED" });
            expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/queue");
            expect(statusOf("a")).toBe("INTERVIEW");
        });

        it("si la borra, se puede deshacer", async () => {
            addApp("a", "APPLIED", 9);
            step("APPLIED", 9);
            const replyId = await record("INTERVIEW");
            load();
            await refuses(replyId, /borrala/);
            interviews = [];
            expect(await undoReply("a", replyId)).toEqual({ ok: true, data: undefined });
            expect(statusOf("a")).toBe("APPLIED");
        });

        it("una de antes de la respuesta no molesta: queda como estaba", async () => {
            addApp("a", "NO_RESPONSE", 90);
            step("INTERVIEW", 60);
            step("NO_RESPONSE", 5);
            load(ago(59));
            expect(await undoReply("a", await record("OFFER"))).toMatchObject({ ok: true });
            expect([statusOf("a"), interviews.length]).toEqual(["NO_RESPONSE", 1]);
        });

        it("pasados los 10 minutos dice eso: borrar la entrevista no serviría", async () => {
            addApp("a", "APPLIED", 9);
            const replyId = await record("INTERVIEW");
            load();
            later(10 * 60_000);
            await refuses(replyId, /10 minutos/);
        });

        it("repetir la misma respuesta no ofrece \"Deshacer\"", async () => {
            addApp("a", "APPLIED", 9);
            await record("INTERVIEW", "Hola");
            load();
            expect(await recordReply("a", "INTERVIEW", "Hola")).toMatchObject({ ok: true, data: { canUndo: false } });
        });
    });

    it("dos clics en Deshacer no se llevan la respuesta anterior", async () => {
        addApp("a", "APPLIED", 9);
        await record("ACTION", "Primera");
        later(60_000);
        const replyId = await record("ACTION", "Segunda");
        const [first, second] = await Promise.all([undoReply("a", replyId), undoReply("a", replyId)]);
        expect(first.ok).toBe(true);
        expect(second.ok).toBe(false);
        expect(events.map(({ note }) => note)).toEqual(["Primera"]);
    });

    it("no toca la de otro perfil, ni sin sesión, ni con ids inválidos", async () => {
        addApp("a", "APPLIED", 9);
        const replyId = await record("REJECTION");
        mocks.findProfile.mockResolvedValue({ id: "profile-2" });
        expect(await undoReply("a", replyId)).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect(await undoReply("a", "")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(await undoReply({} as never, replyId)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        mocks.auth.mockResolvedValue(null);
        await expect(undoReply("a", replyId)).rejects.toThrow("Unauthorized");
        expect(statusOf("a")).toBe("REJECTED");
    });

    it("si cambia entre la lectura y la escritura, no borra nada", async () => {
        addApp("a", "APPLIED", 9);
        const replyId = await record("REJECTION");
        const read = tx.jobApplication.findFirst;
        vi.spyOn(tx.jobApplication, "findFirst").mockImplementationOnce(async (args) => {
            const found = await read(args);
            apps[0].status = "INTERVIEW";
            return found;
        });
        const before = structuredClone(events);
        expect(await undoReply("a", replyId)).toMatchObject({ ok: false, code: "CONFLICT" });
        expect(events).toEqual(before);
    });
});
