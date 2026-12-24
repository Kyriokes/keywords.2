import { describe, expect, it } from "vitest";
import { computeMatchScore } from "@/lib/applications/prepare";
import { checkEligibility, type EligibilityRules, type OfferForEligibility } from "./eligibility";
import { coverageUrl, explainMiss, externalIdsFromUrl, urlNeedles } from "./coverage";

const LEVER = "https://jobs.lever.co/acme/0b1f6d2e-aaaa-bbbb-cccc-1234567890ab";
const miss = (url: string, seen: { decision: string; reason: string | null } | null = null, following: string[] = []) =>
    explainMiss({ url, following, seen });

describe("explainMiss: la búsqueda ya la había visto", () => {
    it("rechazada por un filtro: dice el motivo guardado y qué cambiar", () => {
        const result = miss(LEVER, { decision: "REJECTED", reason: "Match 25% (mínimo 40%)" });
        expect(result).toMatchObject({ gap: "SEEN_FILTERED", follow: null });
        expect(result?.message).toContain("Match 25% (mínimo 40%)");
        expect(result?.message).toContain("Match mínimo con tu CV");
    });

    const seenRejected = (reason: string) => miss(LEVER, { decision: "REJECTED", reason })?.message ?? "";

    /** El motivo tal como lo arma la búsqueda con los filtros reales: si cambia un texto, estos tests se enteran. */
    const reasonOf = (offer: Partial<OfferForEligibility>, rules: Partial<EligibilityRules> = {}) =>
        checkEligibility(
            { source: "lever", title: "Developer", location: "Remote, Argentina", description: "We build web apps.", seniority: null, ...offer },
            { workModes: ["REMOTE"], seniorityPolicy: "FLEXIBLE", minScore: 40, minRelocationSalaryUsd: null, ...rules }
        ).blockers.join(" · ");

    const RELOCATE = "You must be willing to relocate. We build web apps.";

    it.each<[string, string, string]>([
        [reasonOf({ description: "7+ years of experience." }), "Pide 7 años de experiencia", "Cualquier nivel menos liderazgo"],
        [reasonOf({ seniority: "SENIOR", description: "7+ years of experience." }), "Senior: pide 7 años", "Cualquier nivel menos liderazgo"],
        [reasonOf({ seniority: "SENIOR" }, { seniorityPolicy: "JUNIOR_ONLY" }), "Senior", "Cualquier nivel menos liderazgo"],
        [reasonOf({}, { workModes: ["HYBRID"] }), "Remoto", "Modalidades que aceptás"],
        [reasonOf({ location: "Buenos Aires", description: "Hybrid position." }), "Híbrido", "tienen que ser en Buenos Aires"],
        [reasonOf({ location: "Argentina", workModeHint: "ONSITE" }), "Presencial según la publicación", "viene marcado por defecto"],
        [reasonOf({ salaryUsdMonthly: 900 }, { minSalaryUsdMonthly: 2000 }), "Sueldo publicado por debajo de tu mínimo (USD 900)", "Sueldo mínimo (USD por mes)"],
        [reasonOf({ description: RELOCATE }), "Pide mudanza", "solo si el aviso publica un sueldo"],
        [reasonOf({ description: RELOCATE, salaryUsdMonthly: 3000 }, { minRelocationSalaryUsd: 5000 }), "Pide mudanza (sueldo USD 3.000)", "menor que ese sueldo"],
        [reasonOf({ description: RELOCATE }, { minRelocationSalaryUsd: 5000 }), "Pide mudanza sin sueldo publicado", "cambiar tu monto de mudanza no la destraba"],
        [reasonOf({ description: "We use SAP daily." }, { avoidPhrases: ["sap"] }), "Evitás: sap", "Lo que KeyWords aprendió de vos"],
    ])("%j dice qué cambiar", (reason, expected, advice) => {
        expect(reason.replace(/\u00a0/g, " ")).toContain(expected.split(" (")[0]);
        expect(seenRejected(reason)).toContain(advice);
    });

    // Los que arma run.ts, con su mismo texto
    it.each([
        ["Evitás Acme", "Lo que KeyWords aprendió de vos"],
        ["Ya tenés 2 ofertas de Acme este mes", "va hasta 10"],
        ["Los requisitos piden Go, Rust", "CV principal"],
        ["Match 25% (mínimo 40%)", "Match mínimo con tu CV"],
    ])("con %j dice qué cambiar", (reason, advice) => {
        expect(seenRejected(reason)).toContain(advice);
    });

    it.each([
        reasonOf({ location: "United States" }),
        reasonOf({ title: "Developer (Europe)", location: null }),
        reasonOf({ description: "US citizenship required." }),
        reasonOf({ description: "You must reside in Ohio." }),
        reasonOf({ description: "You must be authorized to work in Canada." }),
        reasonOf({ description: "Fluent German required." }),
        reasonOf({ description: "Join our talent pool. We keep every profile on file for future openings." }),
        reasonOf({ title: "Unpaid Developer" }),
        reasonOf({ title: "AI Trainer" }),
        reasonOf({ title: "Tech Lead" }),
        reasonOf({ location: "Córdoba, Argentina", title: "Developer presencial" }, { workModes: ["ONSITE"] }),
        "Aviso en otro idioma",
        reasonOf({ location: "Rosario, Santa Fe, Argentina", workModeHint: "ONSITE" }, { workModes: ["ONSITE"] }),
    ])("con %j avisa que ese filtro no se puede cambiar", (reason) => {
        expect(reason).not.toBe("");
        expect(seenRejected(reason)).toContain("no se puede cambiar");
    });

    it("un Senior al que se le pide 60 no se destraba bajando el match mínimo", () => {
        const { minScore } = checkEligibility(
            { source: "lever", title: "Senior Developer", location: null, description: "Remote.", seniority: "SENIOR" },
            { workModes: ["REMOTE"], seniorityPolicy: "FLEXIBLE", minScore: 40, minRelocationSalaryUsd: null }
        );
        expect(minScore).toBe(60);
        expect(seenRejected(`Match 50% (mínimo ${minScore}%)`)).toContain("bajarlo no alcanza");
        // Con 60 o más de match, bajar el mínimo sí alcanza
        expect(seenRejected("Match 65% (mínimo 70%)")).not.toContain("bajarlo no alcanza");
        expect(seenRejected("Match 25% (mínimo 40%)")).not.toContain("bajarlo no alcanza");
    });

    it("sin match calculable no promete que sumando al CV entra", () => {
        expect(computeMatchScore([], ["node"])).toBeNull();
        expect(computeMatchScore([{ id: "node", category: "LENGUAJE" }], [])).toBeNull();
        const message = seenRejected("Sin keywords para comparar con el CV");
        expect(message).toContain("el aviso no nombre tecnologías");
        expect(message).toContain("no hay ajuste");
    });

    it("con un motivo que no conoce no inventa si se puede cambiar", () => {
        expect(seenRejected("Un filtro nuevo")).toBe("La búsqueda ya la había visto y la descartó la última vez: Un filtro nuevo.");
    });

    it("una que no se pudo guardar no se cuenta como descartada", () => {
        const message = seenRejected("No se pudo guardar: El título no puede estar vacío.");
        expect(message).toContain("no la pudo guardar");
        expect(message).not.toContain("descartó");
    });

    it("con un filtro fijo y otro que se puede cambiar no promete que cambiando entra", () => {
        const message = seenRejected("Pide alemán · Match 25% (mínimo 40%)");
        expect(message).toContain("Match mínimo con tu CV");
        expect(message).toContain("igual queda afuera");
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
        // Ya está cargada: la búsqueda no la vuelve a sumar, así que no se promete que entra
        expect(result?.message).toContain("no la va a volver a sumar");
        expect(result?.message).toContain("otras ofertas");
        expect(result?.message).not.toContain("Entra en la próxima búsqueda");
    });

    it("la de Europa no es la misma empresa que la de Estados Unidos", () => {
        expect(miss("https://jobs.eu.lever.co/acme/1", null, ["lever:acme"])?.gap).toBe("NOT_FOLLOWED");
    });

    it("de SmartRecruiters seguida recuerda que solo se toman las de Argentina", () => {
        expect(miss("https://jobs.smartrecruiters.com/Acme/744000-dev", null, ["smartrecruiters:acme"])?.message).toContain("Argentina");
    });

    it("de SmartRecruiters sin seguir también avisa que solo se toman las de Argentina", () => {
        expect(miss("https://jobs.smartrecruiters.com/Acme/744000-dev")?.message).toContain("Argentina");
    });

    describe("HiringRoom", () => {
        const AD = "https://fravega.hiringroom.com/jobs/get_vacancy/66708149410915a44e5d9e93";

        it("de una empresa que no sigue: ofrece seguirla y dice hasta dónde se lee", () => {
            const result = miss(AD);
            expect(result).toMatchObject({ gap: "NOT_FOLLOWED", follow: "hiringroom:fravega" });
            expect(result?.message).toContain("No seguís a fravega en HiringRoom");
            expect(result?.message).toContain("últimos 90 días");
        });

        it("seguida y nunca vista: puede ser vieja o quedar fuera de las 40", () => {
            const result = miss(AD, null, ["hiringroom:fravega"]);
            expect(result?.gap).toBe("FOLLOWED_NOT_SEEN");
            expect(result?.message).toMatch(/últimos 90 días.*40/);
            // Los de otros títulos no se llegan a leer
            expect(result?.message).toContain("puesto que KeyWords conoce");
        });

        it.each([
            "https://grupoaseconecta.hiringroom.com/jobs/microsite/medife",
            "https://hiringroom.com/jobs/get_vacancy/66708149410915a44e5d9e93/candidates/new",
        ])("%s no dice de qué empresa es: nada cierto para decir", (url) => {
            expect(miss(url)).toBeNull();
        });

        it("está entre los que se pueden seguir cuando un sitio no se lee", () => {
            for (const url of ["https://empleos.acme.com/dev", "https://ar.linkedin.com/jobs/view/1"]) expect(miss(url)?.message).toContain("HiringRoom");
        });
    });

    it.each(["https://acme.com/jobs?gh_jid=123", "https://acme.com/careers?ashby_jid=ab-12"])(
        "%j es de un ATS que sí se lee, en el dominio de la empresa: nada cierto para decir",
        (url) => {
            expect(miss(url)).toBeNull();
            expect(miss(url, { decision: "OTHER_ROLE", reason: null })?.gap).toBe("SEEN_OTHER_ROLE");
        }
    );

    it("no manda a cargar de nuevo la oferta que ya está guardada", () => {
        expect(miss("https://linkedin.com/jobs/view/1")?.message).not.toMatch(/cargá/i);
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
        ["https://Fravega.hiringroom.com/jobs/get_vacancy/66708149410915a44e5d9e93?source=x", "hiringroom:fravega:66708149410915a44e5d9e93"],
        ["https://fravega.hiringroom.com/jobs/get_vacancy/66708149410915a44e5d9e93/candidates/new", "hiringroom:fravega:66708149410915a44e5d9e93"],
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

describe("explainMiss: links de Bumeran y ZonaJobs", () => {
    const LINKS = ["https://www.bumeran.com.ar/empleos/dev-1118498914.html", "https://www.zonajobs.com.ar/empleos/dev-1234567.html"];

    it.each(LINKS)("con la fuente marcada no dice que KeyWords no lee ese sitio: %s", (url) => {
        expect(explainMiss({ url, following: [], sources: ["bumeran"], seen: null })).toBeNull();
    });

    it.each(LINKS)("sin la fuente marcada dice que se puede activar: %s", (url) => {
        const result = explainMiss({ url, following: [], sources: ["remotive"], seen: null });

        expect(result).toMatchObject({ gap: "SOURCE_OFF", follow: null });
        expect(result?.message).toContain('"Bumeran y ZonaJobs"');
        expect(result?.message).not.toContain("no lee");
    });
});
