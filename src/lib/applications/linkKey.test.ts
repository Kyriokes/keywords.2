import { describe, expect, it } from "vitest";
import { linkKey } from "./linkKey";

const same = (a: string, b: string) => expect(linkKey(a), `${a} = ${b}`).toBe(linkKey(b));
const different = (a: string, b: string) => expect(linkKey(a), `${a} ≠ ${b}`).not.toBe(linkKey(b));

describe("linkKey", () => {
    it("la misma oferta con otra escritura del link da la misma clave", () => {
        const offer = "https://boards.greenhouse.io/acme/jobs/123";
        for (const variant of [
            "https://boards.greenhouse.io/acme/jobs/123/",
            "http://boards.greenhouse.io/acme/jobs/123",
            "HTTPS://Boards.Greenhouse.io/acme/jobs/123",
            "boards.greenhouse.io/acme/jobs/123",
            "  https://boards.greenhouse.io/acme/jobs/123  ",
            "https://boards.greenhouse.io/acme/jobs/123?",
            "https://boards.greenhouse.io/acme/jobs/123#",
            "https://boards.greenhouse.io/acme/jobs/123#app",
            "https://boards.greenhouse.io/acme/jobs/123#:~:text=Senior",
            "https://boards.greenhouse.io/acme/jobs/123?gh_src=abc",
            "https://boards.greenhouse.io/acme/jobs/123?utm_source=mail&utm_medium=email&UTM_Campaign=x",
        ]) {
            same(variant, offer);
        }
        same("https://www.acme.com/careers/1", "https://acme.com/careers/1");
        same("https://acme.com", "https://acme.com/");
        same("https://jobs.lever.co/acme/abc?lever-source=LinkedIn", "https://jobs.lever.co/acme/abc");
    });

    it("saca los parámetros de seguimiento y deja los que identifican la oferta", () => {
        same("https://acme.com/jobs?id=7&utm_campaign=x&fbclid=1&gclid=2", "https://acme.com/jobs?id=7");
        different("https://acme.com/jobs?id=7", "https://acme.com/jobs?id=8");
        // gh_jid es el id de la oferta en las páginas de empleo que embeben Greenhouse; gh_src solo el origen
        different("https://acme.com/careers?gh_jid=1", "https://acme.com/careers?gh_jid=2");
        different("https://acme.com/jobs/1?a=1&b=2", "https://acme.com/jobs/1?a=1");
    });

    it("saca el seguimiento de LinkedIn, Indeed y Ashby, y el paso del formulario de Lever y Ashby", () => {
        same("https://www.linkedin.com/jobs/view/999/?trackingId=abc&refId=xyz", "https://www.linkedin.com/jobs/view/999/");
        same("https://ar.indeed.com/viewjob?jk=1&from=serp", "https://ar.indeed.com/viewjob?jk=1");
        same("https://jobs.ashbyhq.com/acme/uuid?src=LinkedIn", "https://jobs.ashbyhq.com/acme/uuid");
        same("https://jobs.lever.co/acme/uuid/apply", "https://jobs.lever.co/acme/uuid");
        same("https://jobs.ashbyhq.com/acme/uuid/application", "https://jobs.ashbyhq.com/acme/uuid");
        // En otros sitios /apply puede ser la página general de postulación, no un paso de la oferta
        different("https://acme.com/careers/apply", "https://acme.com/careers");
        // ref y source en general pueden ser parte de la oferta
        different("https://acme.com/jobs?ref=1", "https://acme.com/jobs?ref=2");
    });

    it("solo el dominio no distingue mayúsculas: en la ruta y en los parámetros pueden ser otra oferta", () => {
        different("https://bit.ly/3AbCdEf", "https://bit.ly/3abcdef");
        different("https://site.com/job?id=AaBb", "https://site.com/job?id=aabb");
        same("https://ACME.com/jobs/Senior-Dev", "https://acme.com/jobs/Senior-Dev");
    });

    it("ofertas distintas no comparten clave", () => {
        different("https://acme.com/jobs/123", "https://acme.com/jobs/124");
        different("https://jobs.acme.com/1", "https://acme.com/1");
        different("https://acme.com:8443/jobs/1", "https://acme.com/jobs/1");
        // Un ancla puede ser la ruta de la oferta (sitios que navegan con #): solo se sacan las que mueven la página
        different("https://careers.acme.com/#/job/1", "https://careers.acme.com/#/job/2");
        different("https://acme.com/careers#job-1", "https://acme.com/careers#job-2");
        different("https://acme.com/careers#job-1", "https://acme.com/careers");
    });

    it("%, _ y la barra invertida son caracteres del link, no comodines", () => {
        different("https://sitio.com/empleos/%", "https://sitio.com/empleos/123");
        different("https://sitio.com/empleos/a_c", "https://sitio.com/empleos/abc");
        different("https://sitio.com/empleos/%25", "https://sitio.com/empleos/x");
        expect(() => linkKey("https://sitio.com/empleos/abc\\")).not.toThrow();
    });

    it("un texto que no es una dirección web se compara tal cual, sin distinguir mayúsculas", () => {
        same("  No Es Un Link  ", "no es un link");
        different("mailto:rrhh@acme.com", "mailto:otra@acme.com");
        expect(linkKey("")).toBe("");
    });
});

describe("linkKey con empresas europeas", () => {
    it("el link del formulario de Lever EU es la misma oferta que la publicación que trae la API", () => {
        expect(linkKey("https://jobs.eu.lever.co/acme/abc/apply?lever-source=LinkedIn")).toBe(linkKey("https://jobs.eu.lever.co/acme/abc"));
    });

    it("la misma ruta en Europa y fuera de Europa son ofertas distintas", () => {
        expect(linkKey("https://jobs.eu.lever.co/acme/abc")).not.toBe(linkKey("https://jobs.lever.co/acme/abc"));
    });
});

describe("linkKey de Bumeran y ZonaJobs", () => {
    const key = linkKey("https://www.bumeran.com.ar/empleos/desarrollador-full-stack-acme-1118709552.html");

    it("los dos sitios y cualquier slug con el mismo id son la misma oferta", () => {
        for (const link of [
            "https://www.zonajobs.com.ar/empleos/desarrollador-full-stack-acme-1118709552.html",
            "http://bumeran.com.ar/empleos/otro-titulo-1118709552.html?utm_source=x",
            "zonajobs.com.ar/empleos/1118709552.html",
            "https://www.bumeran.com.ar/empleos/dev-1118709552.html?recommended=true#top",
        ]) {
            expect(linkKey(link), link).toBe(key);
        }
    });

    it("otro id, otra ruta u otro dominio no", () => {
        for (const link of [
            "https://www.bumeran.com.ar/empleos/desarrollador-full-stack-acme-1118709553.html",
            "https://www.bumeran.com.ar/empleos/dev1118709552.html",
            "https://www.bumeran.com.ar/empresas/acme-1118709552.html",
            "https://www.bumeran.com.ar/empleos/area/dev-1118709552.html",
            "https://www.bumeran.com.ar/empleos/dev-1118709552.html/postular",
            "https://bumeran.com.ar.otro.com/empleos/dev-1118709552.html",
            "https://otrobumeran.com.ar/empleos/dev-1118709552.html",
            "https://www.bumeran.com.pe/empleos/dev-1118709552.html",
        ]) {
            expect(linkKey(link), link).not.toBe(key);
        }
    });
});

describe("linkKey de HiringRoom", () => {
    const AD = "hiringroom.com/jobs/get_vacancy/66708149410915a44e5d9e93";
    const key = linkKey(`https://fravega.${AD}`);

    it("el mismo aviso con parámetros, o su formulario, que va sin la empresa", () => {
        for (const link of [`https://fravega.${AD}?source=linkedin`, `http://fravega.${AD}/#top`, `https://${AD}/candidates/new`, `https://www.${AD}`]) {
            expect(linkKey(link), link).toBe(key);
        }
    });

    it("otro id, otra ruta u otro dominio no", () => {
        for (const link of [
            "https://fravega.hiringroom.com/jobs/get_vacancy/66708149410915a44e5d9e94",
            "https://fravega.hiringroom.com/jobs",
            "https://fravega.hiringroom.com/jobs/microsite/66708149410915a44e5d9e93",
            `https://fravega.${AD}`.replace("hiringroom.com", "otrohiringroom.com"),
            `https://fravega.${AD}`.replace("hiringroom.com", "hiringroom.com.evil.com"),
        ]) {
            expect(linkKey(link), link).not.toBe(key);
        }
    });
});
