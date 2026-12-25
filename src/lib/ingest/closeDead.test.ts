import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ jobApplication: { findMany: vi.fn() }, $executeRaw: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: db }));
const skip = vi.hoisted(() => ({ skipApplications: vi.fn() }));
vi.mock("@/lib/applications/skip", () => skip);
const inspectPosting = vi.hoisted(() => vi.fn<typeof import("./liveness").inspectPosting>());
vi.mock("./liveness", async (original) => ({ ...(await original<typeof import("./liveness")>()), inspectPosting }));

import { closeDeadPostings as closeDead, type CloseDeadOptions } from "./closeDead";
import type { InspectOptions, Liveness, PostingRef } from "./liveness";
import type { AtsSource } from "./sources";

const now = new Date("2026-12-25T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000);

const row = (id: string, fields: Record<string, unknown> = {}) => ({
    id,
    externalId: null,
    link: `https://boards.greenhouse.io/acme/jobs/${id}`,
    applyUrl: null,
    linkCheckedAt: null,
    linkMissedAt: null,
    createdAt: hoursAgo(1_000 - Number(id)),
    ...fields,
});
const says = (liveness: Liveness, throttled = false) => ({ liveness, throttled });
const workable = (id: string, fields: Record<string, unknown> = {}) => row(id, { link: `https://apply.workable.com/acme/j/AAAAAA${id}`, ...fields });

/** Revisa un solo perfil y devuelve cuántas cerró. */
const closeDeadPostings = async (profileId: string, { reviewedBoards = [], ...opts }: CloseDeadOptions & { reviewedBoards?: string[] } = {}) =>
    (await closeDead([{ profileId, reviewedBoards }], opts)).get(profileId) ?? 0;

/** Las ofertas de varios perfiles; el id de cada una empieza con el del perfil. */
const profilesWith = (rows: Record<string, unknown[]>) => {
    db.jobApplication.findMany.mockImplementation(async ({ where }: { where: { profileId: string } }) => rows[where.profileId]);
    return Object.keys(rows).map((profileId) => ({ profileId, reviewedBoards: [] }));
};

/**
 * Lo que se escribió con SQL directo (así no se mueve updatedAt): por oferta, cuándo se revisó y desde cuándo falta. Las
 * fechas tienen que ir como texto en UTC: como Date, Postgres las corre si la sesión tiene otra zona horaria.
 */
const written = () =>
    Object.fromEntries(
        db.$executeRaw.mock.calls.map(([sql, checkedAt, missedAt, id, profileId, ...unchanged]) => {
            const text = sql.join("?");
            expect(text).not.toContain("updatedAt");
            // Si cambió mientras se preguntaba (la reabrieron, tiene otro formulario), la respuesta no es de esta
            for (const column of ["link", "applyUrl", "linkMissedAt"]) expect(text).toContain(`"${column}" IS NOT DISTINCT FROM`);
            expect(unchanged).toHaveLength(3);
            expect(profileId).toMatch(/^profile-/);
            expect(checkedAt).toBe(now.toISOString());
            return [id, { checkedAt: new Date(checkedAt), missedAt: missedAt === null ? null : new Date(missedAt) }];
        })
    );
const askedIds = () => inspectPosting.mock.calls.map(([ref]) => ref.id);

beforeEach(() => {
    vi.clearAllMocks();
    db.$executeRaw.mockResolvedValue(1);
    skip.skipApplications.mockImplementation(async (_profileId: string, items: { id: string }[]) => ({ skipped: items.map(({ id }) => id), learned: [] }));
    inspectPosting.mockResolvedValue(says("OPEN"));
});
afterEach(() => vi.restoreAllMocks());

describe("closeDeadPostings", () => {
    it("la primera vez que falta solo se anota", async () => {
        db.jobApplication.findMany.mockResolvedValue([row("1")]);
        inspectPosting.mockResolvedValue(says("CLOSED"));

        await expect(closeDeadPostings("profile-1", { now })).resolves.toBe(0);

        expect(written()).toEqual({ "1": { checkedAt: now, missedAt: now } });
        expect(skip.skipApplications).not.toHaveBeenCalled();
    });

    it("la segunda, 12 horas después o más, la cierra con su motivo", async () => {
        db.jobApplication.findMany.mockResolvedValue([row("1", { linkMissedAt: hoursAgo(12) })]);
        inspectPosting.mockResolvedValue(says("CLOSED"));

        await expect(closeDeadPostings("profile-1", { now })).resolves.toBe(1);

        expect(skip.skipApplications).toHaveBeenCalledWith(
            "profile-1",
            [{ id: "1", reason: "CLOSED", detail: "Ya no está publicada en Greenhouse" }],
            ["READY", "APPROVED"],
            "LEARNED",
            // Solo si sigue como se la leyó: reabierta o con otro formulario mientras se preguntaba, no se cierra
            { link: "https://boards.greenhouse.io/acme/jobs/1", applyUrl: null, linkMissedAt: hoursAgo(12) }
        );
        // El cierre se escribe de una vez: la falta la borra skipApplications, no una escritura posterior
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });

    it("antes de las 12 horas no se cierra, y cuenta desde la primera falta", async () => {
        db.jobApplication.findMany.mockResolvedValue([row("1", { linkMissedAt: hoursAgo(11.9) })]);
        inspectPosting.mockResolvedValue(says("CLOSED"));

        await expect(closeDeadPostings("profile-1", { now })).resolves.toBe(0);

        expect(skip.skipApplications).not.toHaveBeenCalled();
        expect(written()).toEqual({ "1": { checkedAt: now, missedAt: hoursAgo(11.9) } });
    });

    it("si la oferta tiene dos avisos distintos tienen que faltar los dos", async () => {
        const link = "https://apply.workable.com/acme/j/AAAAAA9";
        const applyUrl = "https://boards.greenhouse.io/acme/jobs/1";
        db.jobApplication.findMany.mockResolvedValue([row("1", { link, applyUrl, linkMissedAt: hoursAgo(24) })]);
        inspectPosting.mockImplementation(async ({ source }: PostingRef) => says(source === "workable" ? "OPEN" : "CLOSED"));

        await expect(closeDeadPostings("profile-1", { now })).resolves.toBe(0);
        expect(written()).toEqual({ "1": { checkedAt: now, missedAt: null } });

        inspectPosting.mockResolvedValue(says("CLOSED"));
        await expect(closeDeadPostings("profile-1", { now })).resolves.toBe(1);
        expect(skip.skipApplications.mock.calls[0][1][0].detail).toBe("Ya no está publicada en Greenhouse ni en Workable");
    });

    it("si está publicada se borra la falta; si no se sabe, no se toca", async () => {
        db.jobApplication.findMany.mockResolvedValue([row("1", { linkMissedAt: hoursAgo(48) }), row("2", { linkMissedAt: hoursAgo(48) })]);
        inspectPosting.mockImplementation(async ({ id }: PostingRef) => says(id === "1" ? "OPEN" : "UNKNOWN"));

        await expect(closeDeadPostings("profile-1", { now })).resolves.toBe(0);

        expect(written()).toEqual({ "1": { checkedAt: now, missedAt: null }, "2": { checkedAt: now, missedAt: hoursAgo(48) } });
        expect(skip.skipApplications).not.toHaveBeenCalled();
    });

    it("no cuenta la que el usuario envió mientras se revisaba", async () => {
        db.jobApplication.findMany.mockResolvedValue([row("1", { linkMissedAt: hoursAgo(24) })]);
        inspectPosting.mockResolvedValue(says("CLOSED"));
        skip.skipApplications.mockResolvedValue({ skipped: [], learned: [] });

        await expect(closeDeadPostings("profile-1", { now })).resolves.toBe(0);
    });

    it("solo mira las del perfil que están en la cola o aprobadas", async () => {
        db.jobApplication.findMany.mockResolvedValue([]);

        await closeDeadPostings("profile-1", { now });

        expect(db.jobApplication.findMany.mock.calls[0][0].where).toEqual({ profileId: "profile-1", status: { in: ["READY", "APPROVED"] } });
    });

    it("no pregunta por las que no puede cerrar: sin link de un ATS, o de Ashby", async () => {
        db.jobApplication.findMany.mockResolvedValue([
            row("1", { link: "https://remotive.com/1" }),
            row("2", { link: null }),
            row("3", { link: "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff" }),
            row("4", { link: "https://remotive.com/4", applyUrl: "https://boards.greenhouse.io/acme/jobs/4" }),
            // El aviso se puede mirar, pero el formulario es de otro sitio
            row("5", { applyUrl: "https://acme.com/form" }),
            row("6", { applyUrl: "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff" }),
        ]);

        await closeDeadPostings("profile-1", { now });

        expect(askedIds()).toEqual(["4"]);
    });

    it("saltea las de una empresa seguida que la búsqueda ya revisó, sin mirar mayúsculas", async () => {
        db.jobApplication.findMany.mockResolvedValue([
            row("1", { externalId: "greenhouse:acme:1" }),
            row("2", { externalId: "greenhouse:acme-labs:2" }),
            // Cargada a mano: la búsqueda no la compara con la lista de la empresa
            row("3"),
        ]);

        await closeDeadPostings("profile-1", { now, reviewedBoards: ["greenhouse:acme"] });

        expect(askedIds()).toEqual(["2", "3"]);
    });

    it("hasta 20, primero las que hace más que no se ven publicadas", async () => {
        const rows = Array.from({ length: 30 }, (_, index) => row(String(index + 1), { linkCheckedAt: hoursAgo(100 + index) }));
        // Nunca revisadas: una recién cargada espera su turno; una vieja va primero
        rows.push(row("98", { createdAt: hoursAgo(1) }), row("99", { createdAt: hoursAgo(500) }));
        db.jobApplication.findMany.mockResolvedValue(rows);

        await closeDeadPostings("profile-1", { now });

        expect(askedIds()).toEqual(["99", ...Array.from({ length: 19 }, (_, index) => String(30 - index))]);
        expect(Object.keys(written())).toHaveLength(20);

        inspectPosting.mockClear();
        await closeDeadPostings("profile-1", { now, limit: 2 });
        expect(askedIds()).toEqual(["99", "30"]);
    });

    it("de a 5, con 8 segundos cada una", async () => {
        const timeout = vi.spyOn(AbortSignal, "timeout");
        db.jobApplication.findMany.mockResolvedValue(Array.from({ length: 12 }, (_, index) => row(String(index + 1))));
        let running = 0;
        let most = 0;
        inspectPosting.mockImplementation(async (_ref: PostingRef, { signal }: InspectOptions = {}) => {
            expect(signal).toBeInstanceOf(AbortSignal);
            most = Math.max(most, ++running);
            await new Promise((resolve) => setTimeout(resolve, 2));
            running--;
            return says("OPEN");
        });

        await closeDeadPostings("profile-1", { now });

        expect(most).toBe(5);
        expect(timeout.mock.calls).toEqual(Array(12).fill([8_000]));
    });

    it("un portal que pide que se le pida menos no recibe más pedidos; las suyas no ocupan lugar ni quedan como revisadas", async () => {
        const lever = (id: string) => row(id, { link: `https://jobs.lever.co/acme/00000000-0000-4000-8000-${id.padStart(12, "0")}` });
        db.jobApplication.findMany.mockResolvedValue([
            ...Array.from({ length: 30 }, (_, index) => lever(String(index + 1))),
            ...Array.from({ length: 25 }, (_, index) => row(String(index + 101))),
        ]);
        inspectPosting.mockImplementation(async ({ source }: PostingRef) => (source === "lever" ? says("UNKNOWN", true) : says("OPEN")));

        await closeDeadPostings("profile-1", { now });

        const sources = inspectPosting.mock.calls.map(([ref]) => ref.source);
        // Las 5 que ya habían salido; después, ninguna más
        expect(sources.filter((source) => source === "lever")).toHaveLength(5);
        expect(sources.filter((source) => source === "greenhouse")).toHaveLength(20);
        // Las de Lever siguen primeras para la próxima
        expect(Object.keys(written()).sort()).toEqual(Array.from({ length: 20 }, (_, index) => String(index + 101)));
    });

    describe("entre todos los perfiles de la corrida", () => {
        it("un portal que ya dijo basta en las búsquedas no recibe ningún pedido, y uno que lo dice acá queda anotado", async () => {
            const throttled = new Set<AtsSource>(["workable"]);
            const lever = "https://jobs.lever.co/acme/00000000-0000-4000-8000-000000000001";
            const profiles = profilesWith({ "profile-1": [workable("1"), row("2", { link: lever })], "profile-2": [workable("3"), row("4")] });
            inspectPosting.mockImplementation(async ({ source }: PostingRef) => (source === "lever" ? says("UNKNOWN", true) : says("OPEN")));

            await closeDead(profiles, { now, throttled });

            expect(inspectPosting.mock.calls.map(([ref]) => ref.source).sort()).toEqual(["greenhouse", "lever"]);
            expect(throttled).toEqual(new Set(["workable", "lever"]));
            expect(Object.keys(written())).toEqual(["4"]);
        });

        it("un mismo aviso se pregunta una vez, y la respuesta vale para todos", async () => {
            const same = { link: "https://boards.greenhouse.io/acme/jobs/7", linkMissedAt: hoursAgo(24) };
            const profiles = profilesWith({
                "profile-1": [row("1", same)],
                "profile-2": [row("2", same)],
                // Otra escritura puede ser otra empresa
                "profile-3": [row("3", { ...same, link: "https://boards.greenhouse.io/Acme/jobs/7" })],
            });
            inspectPosting.mockImplementation(async ({ board }: PostingRef) => says(board === "acme" ? "CLOSED" : "OPEN"));

            await expect(closeDead(profiles, { now })).resolves.toEqual(new Map([["profile-1", 1], ["profile-2", 1]]));

            expect(inspectPosting).toHaveBeenCalledTimes(2);
        });

        it("a Workable, de a un pedido y hasta 5, repartidos entre los perfiles", async () => {
            const many = (from: number) => Array.from({ length: 10 }, (_, index) => workable(String(from + index)));
            const profiles = profilesWith({ "profile-1": many(10), "profile-2": many(20), "profile-3": [workable("30")] });
            let running = 0;
            let most = 0;
            let requests = 0;
            inspectPosting.mockImplementation(async (_ref: PostingRef, { takeRequest }: InspectOptions = {}) => {
                if (!takeRequest!()) return says("UNKNOWN", true);
                requests++;
                most = Math.max(most, ++running);
                await new Promise((resolve) => setTimeout(resolve, 1));
                running--;
                return says("OPEN");
            });

            await closeDead(profiles, { now });

            expect([requests, most]).toEqual([5, 1]);
            expect(Object.keys(written())).toEqual(["10", "11", "20", "21", "30"]);
        });

        it("la otra escritura de una empresa de Workable también gasta uno de los 5 pedidos", async () => {
            const profiles = profilesWith({ "profile-1": Array.from({ length: 5 }, (_, index) => workable(String(index + 1))) });
            let requests = 0;
            inspectPosting.mockImplementation(async (_ref: PostingRef, { takeRequest }: InspectOptions = {}) => {
                for (let i = 0; i < 2; i++) if (takeRequest!()) requests++; else return says("UNKNOWN", true);
                return says("CLOSED");
            });

            await closeDead(profiles, { now });

            expect(requests).toBe(5);
            // La que se quedó sin su segundo pedido no se da por revisada
            expect(Object.keys(written())).toEqual(["1", "2"]);
        });

        it("atiende por turnos, primero al perfil que hace más que no se revisa: con poco tiempo no queda afuera siempre el mismo", async () => {
            const seen = (id: string, hours: number | null) => row(id, { linkCheckedAt: hours === null ? null : hoursAgo(hours) });
            const profiles = profilesWith({
                // Tiene las que hace más que no se ven, pero ayer le tocó
                "profile-1": [seen("10", 900), seen("11", 800), seen("12", 24)],
                "profile-2": [seen("20", 48), seen("21", 48)],
                "profile-3": [seen("30", null)],
            });

            await closeDead(profiles, { now });

            expect(askedIds()).toEqual(["30", "20", "10", "21", "11", "12"]);
        });

        it("si no se pueden leer las de un perfil, los demás siguen", async () => {
            const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
            db.jobApplication.findMany.mockImplementation(async ({ where }: { where: { profileId: string } }) => {
                if (where.profileId === "profile-1") throw new Error("db down");
                return [row("2")];
            });

            await closeDead(["profile-1", "profile-2"].map((profileId) => ({ profileId, reviewedBoards: [] })), { now });

            expect(askedIds()).toEqual(["2"]);
            expect(log).toHaveBeenCalledTimes(1);
        });
    });

    it("si se acaba el tiempo no pregunta más ni escribe lo que quedó a medias", async () => {
        const controller = new AbortController();
        db.jobApplication.findMany.mockResolvedValue(Array.from({ length: 12 }, (_, index) => row(String(index + 1), { linkMissedAt: hoursAgo(24) })));
        inspectPosting.mockImplementation(async () => {
            controller.abort();
            return says("CLOSED");
        });

        await expect(closeDeadPostings("profile-1", { now, signal: controller.signal })).resolves.toBe(0);

        expect(inspectPosting.mock.calls.length).toBeLessThanOrEqual(5);
        expect(db.$executeRaw).not.toHaveBeenCalled();
        expect(skip.skipApplications).not.toHaveBeenCalled();
    });

    it("si una no se puede guardar, las demás siguen y se cuentan", async () => {
        const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
        db.jobApplication.findMany.mockResolvedValue(["1", "2", "3"].map((id) => row(id, { linkMissedAt: hoursAgo(24) })));
        inspectPosting.mockResolvedValue(says("CLOSED"));
        skip.skipApplications.mockRejectedValueOnce(new Error("db down"));

        await expect(closeDeadPostings("profile-1", { now })).resolves.toBe(2);
        expect(log).toHaveBeenCalledTimes(1);
    });
});
