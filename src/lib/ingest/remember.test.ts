import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
    jobApplication: { findMany: vi.fn() },
    ingestedOffer: { updateMany: vi.fn(), findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { rememberDeletedApplications } from "./remember";

/** Lo que la búsqueda consulta para saber si una oferta ya pasó por la cuenta: las mismas decisiones, por id o por link. */
const marked = (externalIds: string[], links: string[]) => ({
    where: {
        profileId: "profile-1",
        decision: { notIn: ["QUEUED", "IN_ACCOUNT"] },
        OR: [{ externalId: { in: externalIds } }, { url: { in: links } }],
    },
    data: { decision: "IN_ACCOUNT", reason: null },
});

beforeEach(() => {
    vi.clearAllMocks();
    db.jobApplication.findMany.mockResolvedValue([]);
    db.ingestedOffer.updateMany.mockResolvedValue({ count: 1 });
    db.ingestedOffer.findMany.mockResolvedValue([]);
});

describe("rememberDeletedApplications", () => {
    it("deja como ya en la cuenta lo que la búsqueda había anotado de las ofertas que se borran, por id o por link", async () => {
        await rememberDeletedApplications("profile-1", [
            // Cargada a mano: no tiene id de la fuente, solo el link
            { externalId: null, link: "https://jobs.lever.co/acme/7" },
            { externalId: "remotive:1", link: "https://remotive.com/1" },
            // Sin id ni link no hay con qué reconocerla
            { externalId: null, link: null },
            { externalId: "remotive:1", link: "https://remotive.com/1" },
        ]);

        // Solo cambia lo que todavía no decía que pasó por la cuenta: una que entró a la cola sigue como tal
        expect(db.ingestedOffer.updateMany.mock.calls).toEqual([
            [marked(["remotive:1"], ["https://jobs.lever.co/acme/7", "https://remotive.com/1"])],
        ]);
        expect(db.jobApplication.findMany).not.toHaveBeenCalled();
    });

    it("sin lista toma todas las postulaciones del perfil: es lo que se borra al vaciar el historial", async () => {
        db.jobApplication.findMany.mockResolvedValue([
            { externalId: "greenhouse:acme:9", link: "https://boards.greenhouse.io/acme/jobs/9" },
            { externalId: null, link: null },
        ]);

        await rememberDeletedApplications("profile-1");

        expect(db.jobApplication.findMany).toHaveBeenCalledWith({ where: { profileId: "profile-1" }, select: { externalId: true, link: true } });
        expect(db.ingestedOffer.updateMany.mock.calls).toEqual([[marked(["greenhouse:acme:9"], ["https://boards.greenhouse.io/acme/jobs/9"])]]);
    });

    it("reconoce por la clave del link una oferta cargada con otra escritura del link", async () => {
        db.ingestedOffer.findMany.mockResolvedValue([
            { id: "offer-1", url: "https://himalayas.app/companies/acme/jobs/x" },
            { id: "offer-2", url: "https://himalayas.app/companies/acme/jobs/y" },
        ]);

        await rememberDeletedApplications("profile-1", [
            { externalId: null, link: "http://www.himalayas.app/companies/acme/jobs/x/?utm_source=li" },
        ]);

        // Lee solo las que todavía no se recuerdan y marca por id las que tienen la misma clave
        expect(db.ingestedOffer.findMany).toHaveBeenCalledWith({
            where: { profileId: "profile-1", decision: { notIn: ["QUEUED", "IN_ACCOUNT"] } },
            select: { id: true, url: true },
        });
        expect(db.ingestedOffer.updateMany).toHaveBeenLastCalledWith({
            where: { profileId: "profile-1", id: { in: ["offer-1"] } },
            data: { decision: "IN_ACCOUNT", reason: null },
        });
    });

    it("sin ningún id ni link no consulta nada", async () => {
        await rememberDeletedApplications("profile-1", [{ externalId: null, link: null }]);
        await rememberDeletedApplications("profile-1", []);
        await rememberDeletedApplications("profile-1");

        expect(db.ingestedOffer.updateMany).not.toHaveBeenCalled();
        expect(db.ingestedOffer.findMany).not.toHaveBeenCalled();
    });

    it("con muchas postulaciones consulta de a tandas", async () => {
        const many = Array.from({ length: 1200 }, (_, index) => ({ externalId: `remotive:${index}`, link: `https://remotive.com/${index}` }));

        await rememberDeletedApplications("profile-1", many);

        const batches = db.ingestedOffer.updateMany.mock.calls.map(([query]) => query.where.OR[0].externalId.in.length);
        expect(batches).toEqual([500, 500, 200]);
    });

    it("si no se puede anotar, no tira: el borrado que pidió el usuario sigue", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
        db.ingestedOffer.updateMany.mockRejectedValue(new Error("connection lost"));

        await expect(rememberDeletedApplications("profile-1", [{ externalId: "remotive:1", link: null }])).resolves.toBeUndefined();

        expect(logged).toHaveBeenCalled();
        logged.mockRestore();
    });
});
