import { describe, expect, it } from "vitest";
import { applyDestination, applyModeForUrl, isKnownFormDestination, isManualOffer } from "./applyMode";

describe("applyModeForUrl", () => {
    it("deja que el agente complete los ATS que no piden cuenta", () => {
        expect(applyModeForUrl("https://job-boards.greenhouse.io/acme/jobs/1")).toBe("EXTERNAL_FORM");
        expect(applyModeForUrl("https://jobs.lever.co/acme/123/apply")).toBe("EXTERNAL_FORM");
        expect(applyModeForUrl("https://www.getonbrd.com/jobs/programming/dev")).toBe("EXTERNAL_FORM");
    });

    it("marca como manuales los portales que piden crear una cuenta", () => {
        expect(applyModeForUrl("https://ciena.wd5.myworkdayjobs.com/en-US/Careers/job/1")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://acme.hiringroom.com/jobs/get_vacancy/1")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://ecosistemas.pandape.computrabajo.com/Detail/1")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://www.bumeran.com.ar/empleos/dev-1.html")).toBe("UNSUPPORTED");
    });

    it("Bumeran y ZonaJobs los envía el usuario", () => {
        for (const url of ["https://www.bumeran.com.ar/empleos/dev-1118498914.html", "https://www.zonajobs.com.ar/empleos/dev-1234567.html"]) {
            expect(applyModeForUrl(url), url).toBe("UNSUPPORTED");
        }
    });

    it("marca como manuales LinkedIn e Indeed, donde el agente no postula", () => {
        expect(applyModeForUrl("https://www.linkedin.com/jobs/view/1/")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://ar.indeed.com/viewjob?jk=1")).toBe("UNSUPPORTED");
    });

    it("un dominio escrito con punto final (o %2e) es el mismo portal, y el acortador de LinkedIn también es LinkedIn", () => {
        expect(applyModeForUrl("https://www.linkedin.com./jobs/view/77")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://LINKEDIN.com./jobs/1")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://www.linkedin.com%2e/jobs")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://wd5.myworkdayjobs.com./acme/job/1")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://lnkd.in/abc")).toBe("UNSUPPORTED");
        expect(isManualOffer("https://acme.com/careers/2", "https://wd5.myworkdayjobs.com./acme/job/1")).toBe(true);
        expect(applyDestination("https://jobs.lever.co./acme/1")).toEqual({ host: "jobs.lever.co", knownAts: true });
        expect(isKnownFormDestination("https://acme.com./apply", "https://acme.com/jobs/1")).toBe(true);
    });

    it("marca como manuales los portales con CAPTCHA, cuenta obligatoria o suscripción paga", () => {
        expect(applyModeForUrl("https://www.empleosit.com.ar/apply-now/?listing_id=108655")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://www.jobleads.com/register/ar/74/abc")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://click.appcast.io/track/abc")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://remoteOK.com/remote-jobs/remote-dev-1137415")).toBe("UNSUPPORTED");
    });

    it("marca como manuales los SuccessFactors, incluido el de Capgemini, que obligan a crear una cuenta con contraseña", () => {
        expect(applyModeForUrl("https://career5.successfactors.eu/careers?company=capgemitecP3")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://careers.capgemini.com/job/Buenos-Aires-Frontend-Deveoper-Ssr/1445312633/")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("https://performancemanager4.successfactors.com/sf/careers/jobreqcareers")).toBe("UNSUPPORTED");
    });

    it("no se confunde con dominios que solo contienen el nombre", () => {
        expect(applyModeForUrl("https://notlinkedin.com.example.org/jobs/1")).toBe("EXTERNAL_FORM");
    });

    it("un link que no se puede leer queda manual: no es un formulario que el agente pueda completar", () => {
        expect(applyModeForUrl("no es un link")).toBe("UNSUPPORTED");
        // Sin esquema no se sabe el dominio: quien lo guarda lo normaliza antes de clasificar
        expect(applyModeForUrl("www.linkedin.com/jobs/view/1")).toBe("UNSUPPORTED");
        expect(applyModeForUrl("mailto:rrhh@acme.example")).toBe("UNSUPPORTED");
    });
});

describe("isManualOffer", () => {
    it("alcanza con que la publicación o el formulario estén en un portal manual", () => {
        expect(isManualOffer("https://www.linkedin.com/jobs/view/1/", "https://acme.com/careers/1")).toBe(true);
        expect(isManualOffer("https://acme.com/careers/1", "https://ar.indeed.com/applystart?jk=1")).toBe(true);
        expect(isManualOffer("https://remotive.com/job/1", "https://jobs.lever.co/acme/1")).toBe(false);
    });

    it("una oferta sin links no se marca como manual", () => {
        expect(isManualOffer(null, undefined)).toBe(false);
        expect(isManualOffer("https://jobs.lever.co/acme/1", null)).toBe(false);
    });
});

describe("applyDestination", () => {
    it("dice a qué dominio se envía la postulación y si es un ATS conocido", () => {
        expect(applyDestination("https://job-boards.greenhouse.io/acme/jobs/1")).toEqual({ host: "job-boards.greenhouse.io", knownAts: true });
        expect(applyDestination("https://jobs.lever.co/acme/123/apply")).toEqual({ host: "jobs.lever.co", knownAts: true });
        expect(applyDestination("https://JOBS.ashbyhq.com/acme/1")).toEqual({ host: "jobs.ashbyhq.com", knownAts: true });
    });

    it("un portal o el sitio de una empresa no es un ATS conocido", () => {
        expect(applyDestination("https://www.getonbrd.com/jobs/programming/dev")).toEqual({ host: "www.getonbrd.com", knownAts: false });
        expect(applyDestination("https://careers.acme.example/apply/1")).toEqual({ host: "careers.acme.example", knownAts: false });
    });

    it("no se confunde con dominios que solo contienen el nombre de un ATS", () => {
        expect(applyDestination("https://greenhouse.io.evil.example/acme/jobs/1").knownAts).toBe(false);
        expect(applyDestination("https://notlever.co/acme").knownAts).toBe(false);
    });

    it("un portal manual nunca cuenta como ATS conocido", () => {
        expect(applyDestination("https://ciena.wd5.myworkdayjobs.com/en-US/Careers/job/1")).toEqual({
            host: "ciena.wd5.myworkdayjobs.com",
            knownAts: false,
        });
    });

    it("sin link válido no hay destino", () => {
        expect(applyDestination("no es un link")).toEqual({ host: null, knownAts: false });
        expect(applyDestination(null)).toEqual({ host: null, knownAts: false });
    });
});

describe("isKnownFormDestination", () => {
    it("acepta un ATS conocido o un portal manual conocido, venga de donde venga la oferta", () => {
        expect(isKnownFormDestination("https://jobs.lever.co/acme/123/apply", "https://remotive.com/job/1")).toBe(true);
        expect(isKnownFormDestination("https://www.linkedin.com/jobs/view/1/", "https://remotive.com/job/1")).toBe(true);
    });

    it("acepta otra página del mismo sitio que ya tenía la oferta", () => {
        expect(isKnownFormDestination("https://acme.com/careers/1/apply", "https://acme.com/careers/1")).toBe(true);
    });

    it("no acepta un sitio cualquiera distinto del que tenía la oferta", () => {
        expect(isKnownFormDestination("https://evil.example/apply", "https://remotive.com/job/1")).toBe(false);
        expect(isKnownFormDestination("https://evil.example/apply", null)).toBe(false);
        expect(isKnownFormDestination("https://acme.com.evil.example/apply", "https://acme.com/careers/1")).toBe(false);
    });

    it("no acepta algo que no es un link http(s)", () => {
        expect(isKnownFormDestination("javascript:alert(1)", "https://acme.com/careers/1")).toBe(false);
        expect(isKnownFormDestination("no es un link", null)).toBe(false);
    });
});

describe("Europa y Greenhouse embebido", () => {
    it.each([
        "https://jobs.eu.lever.co/acme/1",
        "https://job-boards.eu.greenhouse.io/acme/jobs/1",
        "https://boards.eu.greenhouse.io/embed/job_app?for=acme&token=1",
        "https://boards.greenhouse.io/embed/job_board?for=acme",
    ])("%s se trata como el ATS de siempre", (url) => {
        expect(applyModeForUrl(url)).toBe("EXTERNAL_FORM");
        expect(applyDestination(url).knownAts).toBe(true);
        expect(isKnownFormDestination(url, null)).toBe(true);
    });
});
