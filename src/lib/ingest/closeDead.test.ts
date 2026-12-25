import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ jobApplication: { findMany: vi.fn() }, $executeRaw: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: db }));
const skip = vi.hoisted(() => ({ skipApplications: vi.fn() }));
vi.mock("@/lib/applications/skip", () => skip);
const inspectPosting = vi.hoisted(() => vi.fn<typeof import("./liveness").inspectPosting>());
vi.mock("./liveness", async () => ({ ...(await vi.importActual<typeof import("./boards")>("./boards")), inspectPosting }));

import { closeDeadPostings } from "./closeDead";
import type { Liveness, PostingRef } from "./liveness";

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

/**
 * Lo que se escribió con SQL directo (así no se mueve updatedAt): por oferta, cuándo se revisó y desde cuándo falta. Las
 * fechas tienen que ir como texto en UTC: como Date, Postgres las corre si la sesión tiene otra zona horaria.
 */
const written = () =>
    Object.fromEntries(
        db.$executeRaw.mock.calls.map(([sql, checkedAt, missedAt, id, profileId]) => {
            expect(sql.join("?")).not.toContain("updatedAt");
            expect(profileId).toBe("profile-1");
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
            ["READY", "APPROVED"]
        );
        // Si el usuario la devuelve a la cola, vuelve a hacer falta que falte dos veces
        expect(written()).toEqual({ "1": { checkedAt: now, missedAt: null } });
    });

    it("antes de las 12 horas no se cierra, y cuenta desde la primera falta", async () => {
        db.jobApplication.findMany.mockResolvedValue([row("1", { linkMissedAt: hoursAgo(11.9) })]);
        inspectPosting.mockResolvedValue(says("CLOSED"));

        await expect(closeDeadPostings("profile-1", { now })).resolves.toBe(0);

        expect(skip.skipApplications).not.toHaveBeenCalled();
        expect(written()).toEqual({ "1": { checkedAt: now, missedAt: hoursAgo(11.9) } });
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
        inspectPosting.mockImplementation(async (_ref: PostingRef, signal?: AbortSignal) => {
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

    it("un portal que pide que se le pida menos no recibe más pedidos, y las suyas no ocupan lugar", async () => {
        const workable = (id: string) => row(id, { link: `https://apply.workable.com/acme/j/AAAAAA${id}` });
        db.jobApplication.findMany.mockResolvedValue([
            ...Array.from({ length: 30 }, (_, index) => workable(String(index + 1))),
            ...Array.from({ length: 5 }, (_, index) => row(String(index + 101))),
        ]);
        inspectPosting.mockImplementation(async ({ source }: PostingRef) => (source === "workable" ? says("UNKNOWN", true) : says("OPEN")));

        await closeDeadPostings("profile-1", { now });

        const sources = inspectPosting.mock.calls.map(([ref]) => ref.source);
        // Las 5 que ya habían salido; después, ninguna más
        expect(sources.filter((source) => source === "workable")).toHaveLength(5);
        expect(sources.filter((source) => source === "greenhouse")).toHaveLength(5);
        // Las que no se preguntaron siguen primeras para la próxima
        expect(Object.keys(written())).toHaveLength(10);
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
