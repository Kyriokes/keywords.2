import { describe, expect, it } from "vitest";
import { coverageUrl, explainMiss, externalIdsFromUrl, urlNeedles } from "./coverage";

const LEVER = "https://jobs.lever.co/acme/0b1f6d2e-aaaa-bbbb-cccc-1234567890ab";
const miss = (url: string, seen: { decision: string; reason: string | null } | null = null, following: string[] = []) =>
    explainMiss({ url, following, seen });

describe("explainMiss: la búsqueda ya la había visto", () => {
    it("rechazada por un filtro: dice el motivo guardado y qué cambiar", () => {
        const result = miss(LEVER, { decision: "REJECTED", reason: "Match 25% (mínimo 40%)" });
        expect(result).toMatchObject({ gap: "SEEN_FILTERED", follow: null });
        expect(result?.message).toContain("Match 25% (mínimo 40%)");
        expect(result?.message).toContain("match mínimo");
    });

    it.each([
        ["Pide 7 años de experiencia", "Hasta qué nivel postular"],
        ["Senior", "Hasta qué nivel postular"],
        ["Híbrido", "Modalidades que aceptás"],
        ["Sueldo publicado por debajo de tu mínimo (USD 900)", "sueldo mínimo"],
        ["Pide mudanza", "mudanza"],
        ["Evitás Acme", "Lo que KeyWords aprendió de vos"],
        ["Evitás: sap", "Lo que KeyWords aprendió de vos"],
        ["Ya tenés 2 ofertas de Acme este mes", "Postulaciones por empresa en 30 días"],
        ["Los requisitos piden Go, Rust", "CV"],
    ])("con %j dice qué cambiar", (reason, advice) => {
        expect(miss(LEVER, { decision: "REJECTED", reason })?.message).toContain(advice);
    });

    it.each(["Pide ciudadanía o clearance", "Solo para Estados Unidos", "Pide alemán", "Presencial fuera de Buenos Aires"])(
        "con %j avisa que ese filtro no se puede cambiar",
        (reason) => {
            expect(miss(LEVER, { decision: "REJECTED", reason })?.message).toContain("no se puede cambiar");
        }
    );

    it("con un filtro fijo y otro que se puede cambiar no promete que cambiando entra", () => {
        const message = miss(LEVER, { decision: "REJECTED", reason: "Pide alemán · Match 25% (mínimo 40%)" })?.message;
        expect(message).toContain("match mínimo");
        expect(message).toContain("no se puede cambiar");
    });

    it("de otro puesto: manda a los puestos deseados", () => {
        const result = miss(LEVER, { decision: "OTHER_ROLE", reason: null });
        expect(result).toMatchObject({ gap: "SEEN_OTHER_ROLE", follow: null });
        expect(result?.message).toContain("Puestos Deseados");
    });

    it("tomada como repetida de otra: se cuenta como filtrada, con el motivo", () => {
        const result = miss(LEVER, { decision: "IN_ACCOUNT", reason: "Repetida: ya está desde Greenhouse" });
        expect(result?.gap).toBe("SEEN_FILTERED");
        expect(result?.message).toContain("ya está desde Greenhouse");
    });

    it.each([
        ["QUEUED", null],
        ["IN_ACCOUNT", null],
        // Pasaba los filtros y esperaba turno: ningún motivo de la lista es cierto
        ["PASSES", null],
    ])("%s: no hay nada que explicar", (decision, reason) => {
        expect(miss(LEVER, { decision, reason })).toBeNull();
    });
});

describe("explainMiss: la búsqueda nunca la vio", () => {
    it("Lever de una empresa que no sigue: ofrece seguirla", () => {
        expect(miss("https://jobs.lever.co/acme/123")).toMatchObject({ gap: "NOT_FOLLOWED", follow: "lever:acme" });
    });

    it("la empresa a seguir conserva las mayúsculas y la región del link", () => {
        expect(miss("https://jobs.eu.lever.co/Expana/123")?.follow).toBe("lever:Expana@eu");
    });

    it("seguida (sin mirar mayúsculas) y nunca vista", () => {
        const result = miss("https://jobs.lever.co/Acme/123", null, ["greenhouse:otra", "lever:acme"]);
        expect(result).toMatchObject({ gap: "FOLLOWED_NOT_SEEN", follow: null });
        expect(result?.message).toContain("próxima búsqueda");
    });

    it("la de Europa no es la misma empresa que la de Estados Unidos", () => {
        expect(miss("https://jobs.eu.lever.co/acme/1", null, ["lever:acme"])?.gap).toBe("NOT_FOLLOWED");
    });

    it("de SmartRecruiters seguida recuerda que solo se toman las de Argentina", () => {
        expect(miss("https://jobs.smartrecruiters.com/Acme/744000-dev", null, ["smartrecruiters:acme"])?.message).toContain("Argentina");
    });

    it("dominio desconocido", () => {
        const result = miss("https://empleos.acme.com/dev");
        expect(result).toMatchObject({ gap: "UNREADABLE_SITE", follow: null });
        expect(result?.message).toContain("no lee ese sitio");
    });

    it.each([
        ["https://ar.linkedin.com/jobs/view/1", "LinkedIn"],
        ["https://lnkd.in/abc", "LinkedIn"],
        ["https://ar.indeed.com/viewjob?jk=1", "Indeed"],
    ])("%s: KeyWords no lee ese sitio", (url, site) => {
        const result = miss(url);
        expect(result).toMatchObject({ gap: "UNREADABLE_SITE", follow: null });
        expect(result?.message).toContain(`no lee ${site}`);
    });

    it.each([
        "https://remotive.com/remote-jobs/dev/x-1",
        "https://remoteok.com/remote-jobs/1",
        "https://himalayas.app/companies/a/jobs/b",
        "https://www.getonbrd.com/jobs/x",
        "https://jobicy.com/jobs/1",
        "https://ar.computrabajo.com/ofertas-de-trabajo/x",
        // Link corto de Workable: es de un ATS que se lee, pero no dice de qué empresa
        "https://apply.workable.com/j/ABC123",
        "",
        "no es un link",
    ])("%j: nada cierto para decir", (url) => {
        expect(miss(url)).toBeNull();
    });
});

describe("externalIdsFromUrl", () => {
    it.each([
        ["https://job-boards.greenhouse.io/Acme/jobs/123?gh_src=x", "greenhouse:acme:123"],
        ["https://boards.greenhouse.io/embed/job_app?for=acme&token=123", "greenhouse:acme:123"],
        ["https://jobs.lever.co/Acme/ab-12/apply", "lever:acme:ab-12"],
        ["https://jobs.eu.lever.co/acme/ab-12", "lever:acme@eu:ab-12"],
        ["https://jobs.ashbyhq.com/DeepL/ab-12/application", "ashby:deepl:ab-12"],
        ["https://apply.workable.com/acme/j/A1B2C3/", "workable:acme:A1B2C3"],
        ["https://jobs.smartrecruiters.com/Acme/744000123-dev-ssr", "smartrecruiters:acme:744000123"],
    ])("%s → %s, como lo guarda la búsqueda", (url, id) => {
        expect(externalIdsFromUrl(url)).toEqual([id]);
    });

    it.each(["https://jobs.lever.co/acme", "https://empleos.acme.com/1", "x"])("%j: no lo dice", (url) => {
        expect(externalIdsFromUrl(url)).toEqual([]);
    });
});

describe("urlNeedles", () => {
    it("pedazos del link sin el dominio ni el seguimiento, para acotar la consulta", () => {
        const needles = urlNeedles("https://www.Acme.com/empleos/dise%C3%B1o_ux?gh_jid=987&utm_source=x");
        expect(needles).toEqual(expect.arrayContaining(["empleos", "987", "dise", "ux"]));
        expect(needles.join(" ")).not.toMatch(/acme|utm|C3|[%_]/i);
    });

    it("un dominio pelado no es una oferta: sin pedazos", () => {
        expect(urlNeedles("https://acme.com/")).toEqual([]);
    });
});

describe("coverageUrl", () => {
    it("prefiere el link que dice de qué empresa es", () => {
        expect(coverageUrl("https://linkedin.com/jobs/view/1", "jobs.lever.co/acme/1")).toBe("https://jobs.lever.co/acme/1");
    });
    it("si ninguno lo dice, la publicación; sin links, vacío", () => {
        expect(coverageUrl("acme.com/x", "https://otro.com/y")).toBe("https://acme.com/x");
        expect(coverageUrl(undefined, undefined)).toBe("");
    });
});
