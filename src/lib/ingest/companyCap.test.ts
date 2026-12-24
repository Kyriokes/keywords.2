import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({ jobSearchSettings: { findUnique: vi.fn() }, jobApplication: { findMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { companyCapWarnings, companyWindowStart, countsForCompanyCap } from "./companyCap";

const NOW = new Date("2026-10-20T15:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const since = companyWindowStart(NOW);

describe("countsForCompanyCap", () => {
    it("las que siguen en la cola cuentan por la fecha en que se cargaron", () => {
        expect(countsForCompanyCap({ status: "READY", date: daysAgo(5), appliedAt: null }, since)).toBe(true);
        expect(countsForCompanyCap({ status: "APPROVED", date: daysAgo(29), appliedAt: null }, since)).toBe(true);
        expect(countsForCompanyCap({ status: "NEEDS_USER", date: daysAgo(31), appliedAt: null }, since)).toBe(false);
    });

    it("las enviadas cuentan desde que se enviaron, aunque se hayan cargado mucho antes", () => {
        expect(countsForCompanyCap({ status: "APPLIED", date: daysAgo(50), appliedAt: daysAgo(3) }, since)).toBe(true);
        expect(countsForCompanyCap({ status: "INTERVIEW", date: daysAgo(50), appliedAt: daysAgo(10) }, since)).toBe(true);
        expect(countsForCompanyCap({ status: "APPLIED", date: daysAgo(50), appliedAt: daysAgo(40) }, since)).toBe(false);
    });

    it("una enviada sin fecha de envío (cargada a mano) cuenta por la fecha de carga", () => {
        expect(countsForCompanyCap({ status: "APPLIED", date: daysAgo(3), appliedAt: null }, since)).toBe(true);
        expect(countsForCompanyCap({ status: "APPLIED", date: daysAgo(45), appliedAt: null }, since)).toBe(false);
    });

    it("las descartadas, guardadas, rechazadas y sin respuesta no cuentan", () => {
        for (const status of ["SKIPPED", "SAVED", "REJECTED", "NO_RESPONSE"]) {
            expect(countsForCompanyCap({ status, date: daysAgo(1), appliedAt: daysAgo(1) }, since), status).toBe(false);
        }
    });
});

describe("companyCapWarnings", () => {
    const app = (id: string, company: string, fields: Record<string, unknown> = {}) => ({
        id, company, status: "READY", date: daysAgo(2), appliedAt: null, ...fields,
    });

    beforeEach(() => {
        vi.clearAllMocks();
        db.jobSearchSettings.findUnique.mockResolvedValue({ maxPerCompanyPerMonth: 2 });
    });

    it("avisa cuando la empresa de la oferta ya pasa el tope, contando cola y enviadas", async () => {
        db.jobApplication.findMany.mockResolvedValue([
            app("new", "Acme"),
            app("queued", "ACME Inc."),
            app("sent", "acme", { status: "APPLIED", date: daysAgo(50), appliedAt: daysAgo(4) }),
            app("skipped", "Acme", { status: "SKIPPED" }),
            app("other", "Globex"),
        ]);

        expect(await companyCapWarnings("profile-1", ["new"], NOW)).toEqual([
            "Ya son 3 postulaciones a Acme entre la cola y lo enviado en 30 días; tu tope es 2 por empresa.",
        ]);
        expect(db.jobApplication.findMany).toHaveBeenCalledWith({
            where: {
                profileId: "profile-1",
                company: { not: null },
                OR: [{ id: { in: ["new"] } }, { date: { gte: since } }, { appliedAt: { gte: since } }],
            },
            select: { id: true, company: true, status: true, date: true, appliedAt: true },
        });
    });

    it("no avisa si la empresa está dentro del tope", async () => {
        db.jobApplication.findMany.mockResolvedValue([app("new", "Acme"), app("queued", "Acme"), app("other", "Globex")]);

        expect(await companyCapWarnings("profile-1", ["new"], NOW)).toEqual([]);
    });

    it("una oferta vieja que recién se aprueba cuenta aunque se haya cargado hace más de 30 días", async () => {
        db.jobApplication.findMany.mockResolvedValue([app("old", "Acme", { date: daysAgo(40) }), app("a", "Acme"), app("b", "Acme")]);

        expect(await companyCapWarnings("profile-1", ["old"], NOW)).toHaveLength(1);
    });

    it("sin configuración usa el tope por defecto, y sin ofertas no consulta nada", async () => {
        db.jobSearchSettings.findUnique.mockResolvedValue(null);
        db.jobApplication.findMany.mockResolvedValue([app("a", "Acme"), app("b", "Acme"), app("c", "Acme")]);

        expect(await companyCapWarnings("profile-1", ["a"], NOW)).toEqual([
            "Ya son 3 postulaciones a Acme entre la cola y lo enviado en 30 días; tu tope es 2 por empresa.",
        ]);
        vi.clearAllMocks();
        expect(await companyCapWarnings("profile-1", [], NOW)).toEqual([]);
        expect(db.jobApplication.findMany).not.toHaveBeenCalled();
    });
});
