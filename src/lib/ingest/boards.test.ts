import { describe, expect, it } from "vitest";
import { addBoard, atsBoardFromUrl, followedKeys, linkedBoard, platformLabel, replaceBoard, suggestAtsBoards } from "./boards";

describe("atsBoardFromUrl", () => {
    it("reconoce la página de empleos de cada ATS", () => {
        expect(atsBoardFromUrl("https://job-boards.greenhouse.io/coderoad/jobs/4121005009")).toBe("greenhouse:coderoad");
        expect(atsBoardFromUrl("https://boards.greenhouse.io/Stripe/jobs/123?gh_jid=123")).toBe("greenhouse:Stripe");
        expect(atsBoardFromUrl("https://jobs.lever.co/webfx/5c718597-3d8a-4986-9083-de761edfa4d4/apply")).toBe("lever:webfx");
        expect(atsBoardFromUrl("https://jobs.ashbyhq.com/supabase/abc-123")).toBe("ashby:supabase");
        expect(atsBoardFromUrl("https://apply.workable.com/workstate/jobs/view/B289E00FD2")).toBe("workable:workstate");
        expect(atsBoardFromUrl("https://jobs.smartrecruiters.com/Endava/744000154726210-dev")).toBe("smartrecruiters:Endava");
    });

    it("ignora los links que no dicen de qué empresa son", () => {
        // Los links cortos de Workable no traen la cuenta
        expect(atsBoardFromUrl("https://apply.workable.com/j/B289E00FD2/apply")).toBeNull();
    });

    it("ignora otros portales y links inválidos", () => {
        expect(atsBoardFromUrl("https://www.linkedin.com/jobs/view/1/")).toBeNull();
        expect(atsBoardFromUrl("https://himalayas.app/companies/acme/jobs/dev")).toBeNull();
        expect(atsBoardFromUrl("no es un link")).toBeNull();
    });
});

describe("HiringRoom: la empresa es el subdominio", () => {
    const AD = "/jobs/get_vacancy/66708149410915a44e5d9e93";

    it("sale del portal, del diseño nuevo o de un aviso", () => {
        for (const path of ["", "/jobs", "/portal", AD, `${AD}?source=linkedin`]) {
            expect(atsBoardFromUrl(`https://Fravega.hiringroom.com${path}`), path).toBe("hiringroom:fravega");
        }
        expect(linkedBoard("fravega.hiringroom.com/jobs")).toEqual({ board: "hiringroom:fravega" });
        expect(platformLabel("hiringroom:fravega")).toBe("HiringRoom");
    });

    it("lo que no es de una empresa no da ninguna: el sitio general, sus subdominios y los micrositios", () => {
        for (const url of [
            "https://hiringroom.com/jobs",
            `https://hiringroom.com${AD}/candidates/new`,
            "https://www.hiringroom.com/jobs",
            "https://app.hiringroom.com/",
            "https://a.b.hiringroom.com/jobs",
            "https://fravega.hiringroom.com.evil.com/jobs",
            "https://grupoaseconecta.hiringroom.com/jobs/microsite/medife",
        ]) {
            expect(atsBoardFromUrl(url), url).toBeNull();
        }
    });

    it("se sugiere seguirla, salvo que ya se siga", () => {
        const links = [`https://fravega.hiringroom.com${AD}`, "https://grupoaseconecta.hiringroom.com/jobs/microsite/medife"];
        expect(suggestAtsBoards(links, [])).toEqual([{ board: "hiringroom:fravega", offers: 1 }]);
        expect(suggestAtsBoards(links, ["hiringroom:fravega"])).toEqual([]);
    });
});

describe("mayúsculas de la empresa", () => {
    it("el link conserva la escritura de la empresa", () => {
        expect(atsBoardFromUrl("https://jobs.ashbyhq.com/DeepL/123")).toBe("ashby:DeepL");
    });
});

describe("Europa y links embebidos", () => {
    it("los links europeos de Lever marcan la empresa con @eu", () => {
        expect(atsBoardFromUrl("https://jobs.eu.lever.co/acme/1")).toBe("lever:acme@eu");
        expect(atsBoardFromUrl("https://jobs.eu.lever.co/Acme/1/apply")).toBe("lever:Acme@eu");
    });

    it("Greenhouse en Europa usa la misma API, así que no lleva marca", () => {
        expect(atsBoardFromUrl("https://job-boards.eu.greenhouse.io/acme/jobs/1")).toBe("greenhouse:acme");
        expect(atsBoardFromUrl("https://boards.eu.greenhouse.io/acme/jobs/1")).toBe("greenhouse:acme");
    });

    it("saca la empresa de ?for= en los Greenhouse embebidos", () => {
        expect(atsBoardFromUrl("https://boards.greenhouse.io/embed/job_app?for=acme&token=1")).toBe("greenhouse:acme");
        expect(atsBoardFromUrl("https://boards.greenhouse.io/embed/job_board?for=Acme")).toBe("greenhouse:Acme");
        expect(atsBoardFromUrl("https://job-boards.eu.greenhouse.io/embed/job_app?for=acme&token=1")).toBe("greenhouse:acme");
    });

    it("un embebido sin empresa o con una inválida no dice nada", () => {
        expect(atsBoardFromUrl("https://boards.greenhouse.io/embed/job_app?token=1")).toBeNull();
        expect(atsBoardFromUrl("https://boards.greenhouse.io/embed/job_app?for=")).toBeNull();
        expect(atsBoardFromUrl("https://boards.greenhouse.io/embed/job_app?for=a%2Fb")).toBeNull();
        expect(atsBoardFromUrl("https://boards.greenhouse.io/embed/otra_cosa?for=acme")).toBeNull();
    });

    it("el texto del link no elige la región", () => {
        expect(atsBoardFromUrl("https://jobs.lever.co/acme@eu/1")).toBeNull();
    });

    it("la europea y la otra empresa del mismo nombre son distintas al sugerir", () => {
        const links = ["https://jobs.eu.lever.co/acme/1"];

        expect(suggestAtsBoards(links, ["lever:acme"])).toEqual([{ board: "lever:acme@eu", offers: 1 }]);
        expect(suggestAtsBoards(links, ["lever:Acme@EU"])).toEqual([]);
    });
});

describe("suggestAtsBoards", () => {
    it("no sugiere una empresa que ya se sigue con otra escritura", () => {
        expect(suggestAtsBoards(["https://jobs.ashbyhq.com/DeepL/1"], ["ashby:deepl"])).toEqual([]);
        expect(suggestAtsBoards(["https://jobs.ashbyhq.com/deepl/1"], ["ashby:DeepL"])).toEqual([]);
    });

    it("cuenta junta la misma empresa escrita de dos formas, con la primera que aparece", () => {
        const links = ["https://jobs.ashbyhq.com/DeepL/1", "https://jobs.ashbyhq.com/deepl/2"];

        expect(suggestAtsBoards(links, [])).toEqual([{ board: "ashby:DeepL", offers: 2 }]);
        expect(suggestAtsBoards([links], [])).toEqual([{ board: "ashby:DeepL", offers: 1 }]);
    });

    it("cuenta las ofertas por empresa y deja afuera las que ya se siguen", () => {
        const links = [
            "https://jobs.lever.co/webfx/1",
            "https://jobs.lever.co/webfx/2/apply",
            "https://jobs.ashbyhq.com/supabase/3",
            "https://job-boards.greenhouse.io/coderoad/jobs/4",
            "https://www.linkedin.com/jobs/view/5/",
            null,
        ];

        expect(suggestAtsBoards(links, ["ashby:supabase"])).toEqual([
            { board: "lever:webfx", offers: 2 },
            { board: "greenhouse:coderoad", offers: 1 },
        ]);
    });

    it("cuenta una sola vez la oferta que trae el mismo board en el link y en el formulario", () => {
        expect(suggestAtsBoards([["https://jobs.lever.co/webfx/1", "https://jobs.lever.co/webfx/1/apply"]], [])).toEqual([
            { board: "lever:webfx", offers: 1 },
        ]);
    });
});

describe("linkedBoard", () => {
    it("lo que no es un link es un nombre para buscar", () => {
        for (const text of ["Despegar", "Node.js", "booking.com", "acme / labs", ""]) expect(linkedBoard(text)).toBeNull();
    });

    it("de un link pegado sale la empresa, con o sin https y por largo que sea", () => {
        expect(linkedBoard(" https://jobs.lever.co/Expana/123 ")).toEqual({ board: "lever:Expana" });
        expect(linkedBoard("jobs.ashbyhq.com/supabase")).toEqual({ board: "ashby:supabase" });
        expect(linkedBoard(`https://jobs.eu.lever.co/acme?x=${"a".repeat(500)}`)).toEqual({ board: "lever:acme@eu" });
    });

    it("un link a otro sitio no da ninguna empresa", () => {
        expect(linkedBoard("https://www.linkedin.com/jobs/view/1/")).toEqual({ board: null });
        expect(linkedBoard("https://jobs.lever.co")).toEqual({ board: null });
    });
});

describe("las líneas de empresas seguidas", () => {
    it("identifica cada empresa sin mirar mayúsculas", () => {
        expect(followedKeys("lever:Acme\n\n ashby:DeepL ,lever:acme")).toEqual(new Set(["lever:acme", "ashby:deepl"]));
    });

    it("suma una al final", () => {
        expect(addBoard("", "lever:despegar")).toBe("lever:despegar");
        expect(addBoard("ashby:notion\n", "lever:despegar")).toBe("ashby:notion\nlever:despegar");
    });

    it("cambia la que dejó de responder, en su lugar", () => {
        expect(replaceBoard("ashby:notion\nLever:Acme\ngreenhouse:stripe", "lever:acme", "ashby:acme")).toBe(
            "ashby:notion\nashby:acme\ngreenhouse:stripe"
        );
    });

    it("dice en qué plataforma está, separando Europa", () => {
        expect(platformLabel("lever:acme")).toBe("Lever");
        expect(platformLabel("lever:acme@eu")).toBe("Lever (Europa)");
        expect(platformLabel("smartrecruiters:Endava")).toBe("SmartRecruiters");
    });
});
