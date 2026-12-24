import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ ingestedOffer: { findMany: vi.fn() } }));
const settings = vi.hoisted(() => ({ loadSearchSettings: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("./settings", () => settings);

import { findCoverage } from "./coverageLookup";

const URL_ = "https://jobs.lever.co/acme/ab-12";
const row = (decision: string, reason: string | null = null, url = URL_) => ({ decision, reason, url });

beforeEach(() => {
    vi.clearAllMocks();
    settings.loadSearchSettings.mockResolvedValue({ atsBoards: ["lever:acme"] });
    db.ingestedOffer.findMany.mockResolvedValue([]);
});

describe("findCoverage", () => {
    it("busca primero por el externalId del link, solo en el perfil y con tope", async () => {
        db.ingestedOffer.findMany.mockResolvedValue([row("REJECTED", "Pide alemán", "https://otro.com/x")]);

        const result = await findCoverage("profile-1", { link: URL_ });

        expect(result?.gap).toBe("SEEN_FILTERED");
        expect(db.ingestedOffer.findMany).toHaveBeenCalledTimes(1);
        expect(db.ingestedOffer.findMany.mock.calls[0][0]).toMatchObject({
            where: { profileId: "profile-1", externalId: { in: ["lever:acme:ab-12"] } },
            take: expect.any(Number),
        });
    });

    it("sin externalId compara por la clave del link, entre las que contienen sus pedazos", async () => {
        db.ingestedOffer.findMany.mockResolvedValue([
            row("QUEUED", null, "https://acme.com/empleos/123-otro"),
            row("OTHER_ROLE", null, "http://www.acme.com/empleos/123/?utm_source=x"),
        ]);

        const result = await findCoverage("profile-1", { link: "acme.com/empleos/123" });

        expect(result?.gap).toBe("SEEN_OTHER_ROLE");
        const query = db.ingestedOffer.findMany.mock.calls[0][0];
        expect(query.where.profileId).toBe("profile-1");
        expect(query.where.AND).toEqual(expect.arrayContaining([{ url: { contains: "empleos" } }, { url: { contains: "123" } }]));
        expect(query.take).toBeGreaterThan(0);
    });

    it("si alguna de las filas dice que ya entró a la cola, no hay nada que explicar", async () => {
        db.ingestedOffer.findMany.mockResolvedValue([row("REJECTED", "Pide alemán"), row("QUEUED")]);
        await expect(findCoverage("profile-1", { link: URL_ })).resolves.toBeNull();
    });

    it("mira los dos links: el de la publicación y el del formulario", async () => {
        await expect(findCoverage("profile-1", { link: "https://linkedin.com/jobs/view/1", applyUrl: URL_ })).resolves.toMatchObject({
            gap: "FOLLOWED_NOT_SEEN",
        });
    });

    it("sin links no consulta nada", async () => {
        await expect(findCoverage("profile-1", {})).resolves.toBeNull();
        expect(db.ingestedOffer.findMany).not.toHaveBeenCalled();
    });

    it("si la base falla devuelve null: no puede hacer fallar la carga de la oferta", async () => {
        const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
        db.ingestedOffer.findMany.mockRejectedValue(new Error("caída"));
        await expect(findCoverage("profile-1", { link: URL_ })).resolves.toBeNull();
        expect(log).toHaveBeenCalled();
        log.mockRestore();
    });

    it("mira qué portales tiene marcados el perfil", async () => {
        settings.loadSearchSettings.mockResolvedValue({ atsBoards: [], sources: ["bumeran"] });

        await expect(findCoverage("profile-1", { link: "https://www.zonajobs.com.ar/empleos/dev-1.html" })).resolves.toBeNull();
    });

    it("encuentra la oferta de HiringRoom por el link de su formulario, que no dice la empresa", async () => {
        const seen = "https://fravega.hiringroom.com/jobs/get_vacancy/66708149410915a44e5d9e93";
        db.ingestedOffer.findMany.mockImplementation(async ({ where }: { where: { AND?: { url: { contains: string } }[] } }) =>
            where.AND?.every(({ url }) => seen.includes(url.contains)) ? [row("REJECTED", "Pide alemán", seen)] : []
        );

        const result = await findCoverage("profile-1", {
            link: "https://hiringroom.com/jobs/get_vacancy/66708149410915a44e5d9e93/candidates/new",
        });

        expect(result?.gap).toBe("SEEN_FILTERED");
    });

    it("encuentra la oferta vista aunque el link sea del otro sitio y con otro título", async () => {
        const seen = "https://www.bumeran.com.ar/empleos/desarrollador-full-stack-acme-1118709552.html";
        db.ingestedOffer.findMany.mockImplementation(async ({ where }: { where: { AND?: { url: { contains: string } }[] } }) =>
            where.AND?.every(({ url }) => seen.includes(url.contains)) ? [row("REJECTED", "Pide alemán", seen)] : []
        );

        const result = await findCoverage("profile-1", { link: "https://www.zonajobs.com.ar/empleos/dev-1118709552.html" });

        expect(result?.gap).toBe("SEEN_FILTERED");
    });
});
