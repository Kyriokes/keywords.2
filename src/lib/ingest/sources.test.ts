import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    HOST_CONCURRENCY,
    MAX_JSON_BYTES,
    MAX_TEXT_BYTES,
    fetchAggregator,
    fetchAtsBoard,
    fetchGetOnBoard,
    getText,
    htmlToText,
    mapLimit,
    monthlyUsd,
    monthlyUsdRange,
    parseAshby,
    parseAtsBoard,
    parseGetOnBoard,
    parseGreenhouse,
    parseHimalayas,
    parseJobicy,
    parseLever,
    parseRemoteOk,
    parseRemotive,
    parseSmartRecruitersPosting,
    parseWorkable,
    HttpError,
    postTo,
    AGGREGATOR_SOURCES,
    SEARCH_BY_TERM_SOURCES,
    SOURCE_LABELS,
} from "./sources";

describe("htmlToText", () => {
    it("convierte párrafos y viñetas, y decodifica entidades", () => {
        expect(htmlToText("<p>Buscamos &amp; ofrecemos</p><ul><li>React</li><li>Node</li></ul>")).toBe(
            "Buscamos & ofrecemos\n\n• React\n• Node"
        );
    });

    it("entiende el HTML escapado de Greenhouse", () => {
        expect(htmlToText("&lt;p&gt;Hola &amp;amp; chau&lt;/p&gt;")).toBe("Hola & chau");
    });

    it("descarta scripts y estilos", () => {
        expect(htmlToText("<style>p{}</style><p>Texto</p><script>alert(1)</script>")).toBe("Texto");
    });

    it("una entidad numérica fuera de rango no rompe la lectura del aviso", () => {
        // String.fromCodePoint tira RangeError con estos valores: antes se caía el portal entero
        expect(htmlToText("<p>Hola &#99999999; y &#x110000; chau</p>")).toBe("Hola &#99999999; y &#x110000; chau");
    });

    it("no deja caracteres nulos, que la base no puede guardar", () => {
        expect(htmlToText("<p>React&#0; y Node\u0000</p>")).toBe("React y Node");
    });
});

describe("links de postulación", () => {
    it("un formulario que no es http(s) se descarta y la oferta queda con su publicación", () => {
        const [job] = parseRemoteOk([
            { legal: "API terms" },
            { id: "9", position: "Backend", company: "Beta", url: "https://remoteok.com/9", apply_url: "javascript:alert(1)", description: "<b>Go</b>" },
        ]);
        expect(job).toMatchObject({ externalId: "9", applyUrl: null });
    });

    it("un formulario relativo o con espacios no se guarda", () => {
        const jobs = parseLever(
            [
                { id: "a", text: "Dev", hostedUrl: "https://jobs.lever.co/acme/a", applyUrl: "/acme/a/apply", descriptionPlain: "React" },
                { id: "b", text: "Dev", hostedUrl: "https://jobs.lever.co/acme/b", applyUrl: "https://jobs.lever.co/acme/b/apply", descriptionPlain: "React" },
            ],
            "acme"
        );
        expect(jobs.map((job) => job.applyUrl)).toEqual([null, "https://jobs.lever.co/acme/b/apply"]);
    });
});

describe("campos que escribe quien publica", () => {
    const remotive = (fields: Record<string, unknown>) =>
        parseRemotive({ jobs: [{ id: 1, url: "https://remotive.com/1", title: "React Dev", company_name: "Acme", description: "<p>React</p>", ...fields }] });

    it("recorta el título, la empresa y la ubicación a lo que guarda una postulación", () => {
        const [job] = remotive({ title: "T".repeat(5_000), company_name: "C".repeat(5_000), candidate_required_location: "L".repeat(5_000) });

        expect(job.title).toBe("T".repeat(200));
        expect(job.company).toBe("C".repeat(200));
        expect(job.location).toBe("L".repeat(200));
    });

    it("una oferta con un link más largo que el que se puede guardar no entra", () => {
        expect(remotive({ url: `https://remotive.com/${"a".repeat(2_100)}` })).toEqual([]);
    });

    it("un formulario con un link demasiado largo no se guarda y la oferta queda con su publicación", () => {
        const [job] = parseRemoteOk([
            { id: "9", position: "Backend", company: "Beta", url: "https://remoteok.com/9", apply_url: `https://remoteok.com/${"a".repeat(2_100)}`, description: "<b>Go</b>" },
        ]);

        expect(job).toMatchObject({ url: "https://remoteok.com/9", applyUrl: null });
    });
});

describe("Computrabajo pasa por los mismos recortes que las demás fuentes", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("recorta el título y la empresa de una tarjeta", async () => {
        const card =
            `<article class="box_offer" data-id="ABC123"><a class="js-o-link fc_base" href="/ofertas-de-trabajo/oferta-ABC123">${"T".repeat(900)}</a>` +
            `<a class="fc_base t_ellipsis">${"C".repeat(900)}</a><p class="fs13 fc_aux mt15">Hoy</p></article>`;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (url: string) => new Response(url.includes("/trabajo-de-") ? card : `<div div-link="oferta"><p>Programador React</p></div>`))
        );

        const jobs = await fetchAggregator("computrabajo", ["Full Stack Developer"]);

        expect(jobs).toHaveLength(1);
        expect(jobs[0]).toMatchObject({ externalId: "ABC123", url: "https://ar.computrabajo.com/ofertas-de-trabajo/oferta-ABC123", description: "Programador React" });
        expect(jobs[0].title).toHaveLength(200);
        expect(jobs[0].company).toHaveLength(200);
    });
});

describe("parsers", () => {
    it("Remotive", () => {
        const jobs = parseRemotive({
            jobs: [
                { id: 1, url: "https://remotive.com/1", title: "React Dev", company_name: "Acme", description: "<p>React</p>", candidate_required_location: "Worldwide" },
                { id: 2, url: "https://remotive.com/2", title: "", description: "<p>x</p>" },
            ],
        });
        expect(jobs).toEqual([
            { source: "remotive", externalId: "1", title: "React Dev", company: "Acme", url: "https://remotive.com/1", applyUrl: null, description: "React", location: "Worldwide" },
        ]);
    });

    it("Remote OK ignora el aviso legal del primer elemento", () => {
        const jobs = parseRemoteOk([
            { legal: "API terms" },
            { id: "9", position: "Backend", company: "Beta", url: "https://remoteok.com/9", apply_url: "https://beta.com/apply", description: "<b>Go</b>" },
        ]);
        expect(jobs).toHaveLength(1);
        expect(jobs[0]).toMatchObject({ externalId: "9", applyUrl: "https://beta.com/apply", description: "Go" });
    });

    it("Himalayas", () => {
        const jobs = parseHimalayas({
            jobs: [{ guid: "g1", title: "QA", companyName: "Gamma", applicationLink: "https://himalayas.app/j/1", description: "<p>QA</p>", locationRestrictions: ["Argentina", "Chile"] }],
        });
        expect(jobs[0]).toMatchObject({ externalId: "g1", company: "Gamma", location: "Argentina, Chile" });
    });

    it("Himalayas: resume las listas largas de países y marca worldwide las que no restringen", () => {
        const countries = ["Albania", "Argentina", "Brazil", "Chile", "Spain"];
        const jobs = parseHimalayas({
            jobs: [
                { guid: "g2", title: "Dev", applicationLink: "https://himalayas.app/j/2", description: "x", locationRestrictions: countries },
                { guid: "g3", title: "Dev", applicationLink: "https://himalayas.app/j/3", description: "x", locationRestrictions: [] },
                { guid: "g4", title: "Dev", applicationLink: "https://himalayas.app/j/4", description: "x", locationRestrictions: ["United States", "Canada", "Mexico", "Spain"] },
            ],
        });
        expect(jobs.map((job) => job.location)).toEqual([
            "Argentina y 4 países más",
            "Worldwide",
            "United States, Canada, Mexico, Spain",
        ]);
    });

    it("Jobicy", () => {
        const jobs = parseJobicy({
            jobs: [
                {
                    id: 155937,
                    url: "https://jobicy.com/jobs/155937-dev",
                    jobTitle: "Full-Stack Engineer",
                    companyName: "Elevenlabs",
                    jobGeo: "LATAM",
                    jobDescription: "<h3>About</h3><p>React &amp; Node</p>",
                },
                { id: 2, url: "https://jobicy.com/jobs/2", jobTitle: "", jobDescription: "<p>x</p>" },
            ],
        });
        expect(jobs).toEqual([
            {
                source: "jobicy",
                externalId: "155937",
                title: "Full-Stack Engineer",
                company: "Elevenlabs",
                url: "https://jobicy.com/jobs/155937-dev",
                applyUrl: null,
                description: "About\nReact & Node",
                location: "LATAM",
            },
        ]);
    });

    it("Get on Board", () => {
        const jobs = parseGetOnBoard({
            data: [
                {
                    id: "dev-123",
                    attributes: { title: "Dev", description: "<p>Hacer cosas</p>", functions: "<p>Más</p>", remote: true, company: { data: { attributes: { name: "Delta" } } } },
                    links: { public_url: "https://www.getonbrd.com/jobs/dev-123" },
                },
            ],
        });
        expect(jobs[0]).toMatchObject({ externalId: "dev-123", company: "Delta", location: "Remoto", description: "Hacer cosas\n\nMás" });
    });

    it("Get on Board: arma la ubicación con la modalidad, la ciudad y los países permitidos", () => {
        const names = (items: string[], type: string) => ({ data: items.map((name) => ({ id: name, type, attributes: { name } })) });
        const offer = (id: string, attributes: Record<string, unknown>) => ({
            id,
            attributes: { title: "Dev", description: "<p>React</p>", ...attributes },
            links: { public_url: `https://www.getonbrd.com/jobs/${id}` },
        });
        const jobs = parseGetOnBoard({
            data: [
                offer("remoto", { remote_modality: "fully_remote", countries: ["Remote"] }),
                offer("remoto-local", {
                    remote_modality: "remote_local",
                    countries: ["Remote"],
                    location_regions: names(["South America"], "region"),
                    location_tenants: names(["Mexico"], "country"),
                }),
                offer("hibrido", {
                    remote_modality: "hybrid",
                    countries: ["Chile"],
                    location_cities: { data: [{ id: "1", type: "tenant_city", attributes: { name: "Santiago", country: "Chile" } }] },
                }),
                offer("presencial", { remote_modality: "no_remote", countries: ["Argentina"] }),
            ],
        });
        expect(jobs.map((job) => job.location)).toEqual([
            "Remoto",
            "Remoto desde South America, Mexico",
            "Híbrido · Santiago, Chile",
            "Presencial · Argentina",
        ]);
    });

    it("Get on Board: toma el nivel que publica el portal (Expert cuenta como Senior)", () => {
        const level = (name: string) => ({ data: { id: "1", type: "seniority", attributes: { name } } });
        const offer = (id: string, seniority?: unknown) => ({
            id,
            attributes: { title: "Dev", description: "<p>React</p>", seniority },
            links: { public_url: `https://www.getonbrd.com/jobs/${id}` },
        });
        const jobs = parseGetOnBoard({
            data: [
                offer("senior", level("Senior")),
                offer("ssr", level("Semi Senior")),
                offer("junior", level("Junior")),
                offer("sin-experiencia", level("No experience")),
                offer("expert", level("Expert")),
                offer("sin-expandir", { data: { id: "4", type: "seniority" } }),
                offer("sin-nivel"),
            ],
        });
        expect(jobs.map((job) => job.seniorityHint ?? null)).toEqual(["SENIOR", "SEMI_SENIOR", "JUNIOR", "TRAINEE", "SENIOR", null, null]);
    });

    it("Greenhouse, Lever y Ashby prefijan el id con la empresa", () => {
        const greenhouse = parseGreenhouse(
            { jobs: [{ id: 5, title: "SRE", absolute_url: "https://boards.greenhouse.io/acme/jobs/5", content: "&lt;p&gt;SRE&lt;/p&gt;", location: { name: "Remote" } }] },
            "acme"
        );
        expect(greenhouse[0]).toMatchObject({ externalId: "acme:5", company: "acme", description: "SRE", location: "Remote" });

        const lever = parseLever(
            [{ id: "ab", text: "PM", hostedUrl: "https://jobs.lever.co/beta/ab", applyUrl: "https://jobs.lever.co/beta/ab/apply", descriptionPlain: "Producto", lists: [{ text: "Requisitos", content: "<li>SQL</li>" }] }],
            "beta"
        );
        expect(lever[0]).toMatchObject({ externalId: "beta:ab", applyUrl: "https://jobs.lever.co/beta/ab/apply" });
        expect(lever[0].description).toContain("Requisitos\n• SQL");

        const ashby = parseAshby({ jobs: [{ id: "x1", title: "Eng", jobUrl: "https://jobs.ashbyhq.com/c/x1", descriptionPlain: "Código" }] }, "c");
        expect(ashby[0]).toMatchObject({ externalId: "c:x1", description: "Código" });
    });

    it("toleran respuestas inesperadas sin romperse", () => {
        for (const value of [null, {}, [], "error", { jobs: "no" }]) {
            expect(parseRemotive(value)).toEqual([]);
            expect(parseRemoteOk(value)).toEqual([]);
            expect(parseGreenhouse(value, "x")).toEqual([]);
            expect(parseLever(value, "x")).toEqual([]);
        }
    });
});

describe("fetchGetOnBoard", () => {
    const offer = (id: string) => ({
        id,
        attributes: { title: "Desarrollador/a Full-Stack", description: "<p>React</p>" },
        links: { public_url: `https://www.getonbrd.com/jobs/${id}` },
    });
    // Una respuesta por pedido: cada página de una categoría trae una oferta con su número
    const portal = (programmingPages: number) =>
        vi.fn(async (url: string) => {
            const { pathname, searchParams } = new URL(url);
            const page = searchParams.get("page") ?? "1";
            if (pathname.endsWith("/search/jobs")) {
                return { data: [offer(`busqueda-${searchParams.get("query")?.toLowerCase().replaceAll(" ", "-")}`)], meta: { total_pages: 1 } };
            }
            if (pathname.includes("/categories/programming/")) return { data: [offer(`programming-${page}`)], meta: { total_pages: programmingPages } };
            if (pathname.includes("/categories/machine-learning-ai/")) return { data: [offer(`ia-${page}`)], meta: { total_pages: 1 } };
            throw new Error(`pedido inesperado: ${url}`);
        });
    const pagesOf = (get: ReturnType<typeof portal>, category: string) =>
        get.mock.calls.map(([url]) => new URL(url)).filter((url) => url.pathname.includes(`/categories/${category}/`)).map((url) => url.searchParams.get("page"));

    it("además de buscar cada puesto, lee enteras las categorías de programación y de IA", async () => {
        const get = portal(2);

        const jobs = await fetchGetOnBoard(["Full Stack Developer"], get);

        expect(jobs.map((job) => job.externalId).sort()).toEqual(["busqueda-full-stack-developer", "ia-1", "programming-1", "programming-2"]);
        expect(pagesOf(get, "programming")).toEqual(["1", "2"]);
    });

    it("no lee más de 6 páginas por categoría aunque el portal diga que hay más", async () => {
        const get = portal(50);

        await fetchGetOnBoard(["Full Stack Developer"], get);

        expect(pagesOf(get, "programming")).toEqual(["1", "2", "3", "4", "5", "6"]);
    });
});

describe("sueldo publicado", () => {
    it("monthlyUsd pasa el sueldo a USD por mes y descarta otras monedas", () => {
        expect(monthlyUsd(120000, 150000, "USD", "annual")).toBe(10000);
        expect(monthlyUsd(null, 3000, "usd", "monthly")).toBe(3000);
        expect(monthlyUsd(25, undefined, "USD", "hourly")).toBe(4000);
        expect(monthlyUsd(450900, null, "MXN", "yearly")).toBeUndefined();
        expect(monthlyUsd(5000, null, null, "monthly")).toBeUndefined();
        expect(monthlyUsd(0, null, "USD", "monthly")).toBeUndefined();
        expect(monthlyUsd(5000, null, "USD", "por proyecto")).toBeUndefined();
    });

    it("lee el período como palabra entera y convierte los quincenales", () => {
        expect(monthlyUsd(3000, 4000, "USD", "biweekly")).toBe(6500);
        expect(monthlyUsd(3000, null, "USD", "bi-week-salary")).toBe(6500);
        expect(monthlyUsd(3000, null, "USD", "semi-monthly")).toBe(6000);
        expect(monthlyUsd(3000, null, "USD", "semi-month-salary")).toBe(6000);
        expect(monthlyUsd(6000, null, "USD", "bi-month-salary")).toBe(3000);
        expect(monthlyUsd(9000, null, "USD", "quarterly")).toBe(3000);
        // "holidays" no es un sueldo por día
        expect(monthlyUsd(100000, null, "USD", "per-year-salary (holidays incl.)")).toBe(8333);
        expect(monthlyUsd(4000, null, "USD", "per-month-salary")).toBe(4000);
        expect(monthlyUsd(25, null, "USD", "per-hour-wage")).toBe(4000);
        expect(monthlyUsd(200, null, "USD", "per-day-wage")).toBe(4200);
        expect(monthlyUsd(1000, null, "USD", "Weekly")).toBe(4333);
    });

    it("un período que no conoce o que se presta a dos lecturas no se convierte", () => {
        // "bimonthly" es dos veces por mes o cada dos meses, según quién lo escriba
        expect(monthlyUsd(3000, null, "USD", "bimonthly")).toBeUndefined();
        expect(monthlyUsd(3000, null, "USD", "bi-monthly")).toBeUndefined();
        expect(monthlyUsd(3000, null, "USD", "every two weeks")).toBeUndefined();
        expect(monthlyUsd(3000, null, "USD", "twice a month")).toBeUndefined();
        expect(monthlyUsd(3000, null, "USD", "one-time")).toBeUndefined();
        expect(monthlyUsd(3000, null, "USD", "holidays")).toBeUndefined();
        expect(monthlyUsd(3000, null, "USD", null)).toBeUndefined();
    });

    it("si solo se publica el máximo, no se lo toma como mínimo", () => {
        expect(monthlyUsdRange(0, 90000, "USD", "year")).toEqual({ salaryUsdMonthly: undefined, salaryMaxUsdMonthly: 7500 });
        expect(monthlyUsdRange(60000, 90000, "USD", "year")).toEqual({ salaryUsdMonthly: 5000, salaryMaxUsdMonthly: 7500 });
        expect(monthlyUsdRange(60000, null, "USD", "year")).toEqual({ salaryUsdMonthly: 5000, salaryMaxUsdMonthly: 5000 });
        // Remote OK manda salary_min 0 cuando el aviso solo dice "hasta"
        const [remoteOk] = parseRemoteOk([
            { legal: "x" },
            { id: 1, position: "Dev", url: "https://remoteok.com/1", description: "<p>React</p>", salary_min: 0, salary_max: 90000 },
        ]);
        expect(remoteOk.salaryUsdMonthly).toBeUndefined();
        expect(remoteOk.salaryMaxUsdMonthly).toBe(7500);
    });

    it("cada portal informa el sueldo con sus propios campos", () => {
        const html = "<p>React</p>";
        expect(
            parseHimalayas({ jobs: [{ guid: "h", title: "Dev", applicationLink: "https://himalayas.app/j/h", description: html, minSalary: 2500, maxSalary: 7000, currency: "USD", salaryPeriod: "monthly" }] })[0]
                .salaryUsdMonthly
        ).toBe(2500);
        expect(
            parseGetOnBoard({ data: [{ id: "g", attributes: { title: "Dev", description: html, min_salary: 2300, max_salary: 3300 }, links: { public_url: "https://www.getonbrd.com/jobs/g" } }] })[0]
                .salaryUsdMonthly
        ).toBe(2300);
        expect(
            parseRemoteOk([{ legal: "x" }, { id: 1, position: "Dev", url: "https://remoteok.com/1", description: html, salary_min: 120000, salary_max: 160000 }])[0].salaryUsdMonthly
        ).toBe(10000);
        expect(
            parseJobicy({ jobs: [{ id: 2, url: "https://jobicy.com/jobs/2", jobTitle: "Dev", jobDescription: html, salaryMin: 96000, salaryCurrency: "USD", salaryPeriod: "yearly" }] })[0]
                .salaryUsdMonthly
        ).toBe(8000);
        expect(
            parseLever(
                [{ id: "l", text: "Dev", hostedUrl: "https://jobs.lever.co/acme/l", descriptionPlain: "React", salaryRange: { min: 4000, max: 5000, currency: "USD", interval: "per-month-salary" } }],
                "acme"
            )[0].salaryUsdMonthly
        ).toBe(4000);
    });
});

describe("Workable y SmartRecruiters", () => {
    it("SmartRecruiters: avisa si le frenaron los detalles, que faltan sin que falle el pedido", async () => {
        const detailStatus = async (status: number) => {
            const answer = (url: string) => (url.includes("?") ? Response.json({ totalFound: 1, content: [{ id: "7" }] }) : new Response("", { status }));
            vi.stubGlobal("fetch", vi.fn(async (url: string) => answer(url)));
            const listing = await fetchAtsBoard("smartrecruiters", "Endava");
            vi.unstubAllGlobals();
            return listing;
        };

        expect(await detailStatus(429)).toEqual({ jobs: [], openIds: ["endava:7"], throttled: true });
        expect(await detailStatus(500)).toEqual({ jobs: [], openIds: ["endava:7"], throttled: false });
    });

    it("Workable: ofertas de la cuenta con sus países y si son remotas", () => {
        const jobs = parseWorkable(
            {
                name: "Workstate",
                jobs: [
                    {
                        shortcode: "B289E00FD2",
                        title: "Senior Full Stack Developer - LATAM Remote",
                        url: "https://apply.workable.com/j/B289E00FD2",
                        application_url: "https://apply.workable.com/j/B289E00FD2/apply",
                        telecommuting: true,
                        locations: [{ country: "Colombia" }, { country: "Argentina" }],
                        description: "<p>React y Node</p>",
                    },
                    { shortcode: "X1", title: "Contador", url: "https://apply.workable.com/j/X1", telecommuting: false, country: "Mexico", city: "CDMX", description: "<p>x</p>" },
                    { shortcode: "X2", title: "Sin descripción", url: "https://apply.workable.com/j/X2" },
                ],
            },
            "workstate"
        );
        expect(jobs).toEqual([
            {
                source: "workable",
                externalId: "workstate:B289E00FD2",
                title: "Senior Full Stack Developer - LATAM Remote",
                company: "Workstate",
                url: "https://apply.workable.com/j/B289E00FD2",
                applyUrl: "https://apply.workable.com/j/B289E00FD2/apply",
                description: "React y Node",
                location: "Remoto desde Colombia, Argentina",
            },
            expect.objectContaining({ externalId: "workstate:X1", location: "CDMX, Mexico" }),
        ]);
    });

    it("SmartRecruiters: arma la oferta con el detalle de la publicación", () => {
        const detail = (location: Record<string, unknown>) => ({
            id: "744000154726210",
            name: "Full Stack Developer",
            company: { name: "Endava", identifier: "Endava" },
            location: { city: "Buenos Aires", country: "ar", fullLocation: "Buenos Aires, Argentina", ...location },
            postingUrl: "https://jobs.smartrecruiters.com/Endava/744000154726210-full-stack-developer",
            applyUrl: "https://jobs.smartrecruiters.com/Endava/744000154726210-full-stack-developer?oga=true",
            jobAd: { sections: { jobDescription: { text: "<p>React</p>" }, qualifications: { text: "<p>Node</p>" } } },
        });

        expect(parseSmartRecruitersPosting(detail({ remote: true }), "endava")).toEqual({
            source: "smartrecruiters",
            externalId: "endava:744000154726210",
            title: "Full Stack Developer",
            company: "Endava",
            url: "https://jobs.smartrecruiters.com/Endava/744000154726210-full-stack-developer",
            applyUrl: "https://jobs.smartrecruiters.com/Endava/744000154726210-full-stack-developer?oga=true",
            description: "React\n\nNode",
            location: "Remoto desde Buenos Aires, Argentina",
        });
        expect(parseSmartRecruitersPosting(detail({ hybrid: true }), "endava")?.location).toBe("Híbrido · Buenos Aires, Argentina");
        expect(parseSmartRecruitersPosting(detail({}), "endava")?.location).toBe("Presencial · Buenos Aires, Argentina");
        expect(parseSmartRecruitersPosting({ id: "1", name: "Sin texto" }, "endava")).toBeNull();
    });
});

describe("parseAtsBoard", () => {
    it("acepta Workable y SmartRecruiters", () => {
        expect(parseAtsBoard("workable:workstate")).toEqual({ source: "workable", board: "workstate", key: "workable:workstate" });
        expect(parseAtsBoard("SmartRecruiters:Endava")).toEqual({ source: "smartrecruiters", board: "Endava", key: "smartrecruiters:endava" });
    });

    it("acepta source:empresa y rechaza el resto", () => {
        expect(parseAtsBoard(" Greenhouse:Stripe ")).toEqual({ source: "greenhouse", board: "Stripe", key: "greenhouse:stripe" });
        expect(parseAtsBoard("lever:netflix")).toEqual({ source: "lever", board: "netflix", key: "lever:netflix" });
        expect(parseAtsBoard("workday:acme")).toBeNull();
        expect(parseAtsBoard("greenhouse:../admin")).toBeNull();
        expect(parseAtsBoard("stripe")).toBeNull();
    });
});

describe("mayúsculas de la empresa", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("parseAtsBoard conserva la escritura en board y da la identidad en key", () => {
        expect(parseAtsBoard("Ashby:DeepL")).toEqual({ source: "ashby", board: "DeepL", key: "ashby:deepl" });
        expect(parseAtsBoard("lever:Expana")).toEqual({ source: "lever", board: "Expana", key: "lever:expana" });
    });

    it("pide la empresa como está escrita; los ids de las ofertas y de lo publicado van en minúsculas", async () => {
        const posting = { id: "AbC-1", text: "Full Stack Developer", hostedUrl: "https://jobs.lever.co/Expana/AbC-1", descriptionPlain: "React" };
        const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => Response.json([posting]));
        vi.stubGlobal("fetch", fetchMock);

        const listing = await fetchAtsBoard("lever", "Expana");

        expect(fetchMock.mock.calls[0][0]).toBe("https://api.lever.co/v0/postings/Expana?mode=json");
        // El id de la publicación no se toca: solo el nombre de la empresa
        expect(listing.openIds).toEqual(["expana:AbC-1"]);
        expect(listing.jobs).toEqual([expect.objectContaining({ externalId: "expana:AbC-1", company: "Expana" })]);
    });

    it("en los cinco ATS el id de la oferta lleva la empresa en minúsculas", () => {
        const base = { id: "7", title: "Dev", name: "Dev", text: "Dev", shortcode: "7" };
        const link = "https://example.com/7";
        const ids = [
            ...parseGreenhouse({ jobs: [{ ...base, absolute_url: link, content: "x" }] }, "DeepL"),
            ...parseLever([{ ...base, hostedUrl: link, descriptionPlain: "x" }], "DeepL"),
            ...parseAshby({ jobs: [{ ...base, jobUrl: link, descriptionPlain: "x" }] }, "DeepL"),
            ...parseWorkable({ jobs: [{ ...base, url: link, description: "x" }] }, "DeepL"),
            parseSmartRecruitersPosting({ ...base, postingUrl: link, jobAd: { sections: { jobDescription: { text: "x" } } } }, "DeepL")!,
        ].map((parsed) => parsed.externalId);

        expect(ids).toEqual(Array(5).fill("deepl:7"));
    });
});

describe("tamaño de las respuestas", () => {
    afterEach(() => vi.unstubAllGlobals());

    /** Una respuesta que no termina nunca: manda bloques de 1 MB mientras se los pidan. */
    const endless = () => {
        let sent = 0;
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                sent++;
                controller.enqueue(new Uint8Array(1_000_000).fill(32));
            },
        });
        return { response: new Response(body), blocks: () => sent };
    };

    it("getText devuelve la página cuando entra en el tope", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => new Response("<p>Programador — ñandú</p>")));

        await expect(getText("https://ar.computrabajo.com/trabajo-de-programador")).resolves.toBe("<p>Programador — ñandú</p>");
    });

    it("getText corta una página que no termina nunca en vez de leerla entera", async () => {
        const { response, blocks } = endless();
        vi.stubGlobal("fetch", vi.fn(async () => response));

        await expect(getText("https://ar.computrabajo.com/trabajo-de-programador")).rejects.toThrow(/supera/);
        // Deja de pedir apenas pasa el tope (más lo que el stream ya tenía en cola)
        expect(blocks() * 1_000_000).toBeLessThan(MAX_TEXT_BYTES + 4_000_000);
    });

    it("no lee el cuerpo si el portal ya avisa que es más grande que el tope", async () => {
        const cancel = vi.fn();
        const body = new ReadableStream<Uint8Array>({ pull: (controller) => controller.enqueue(new Uint8Array(10)), cancel });
        vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { headers: { "content-length": String(MAX_TEXT_BYTES + 1) } })));

        await expect(getText("https://ar.computrabajo.com/trabajo-de-programador")).rejects.toThrow(/supera/);
        expect(cancel).toHaveBeenCalled();
    });

    it("el JSON de un ATS también tiene tope", async () => {
        const { response, blocks } = endless();
        vi.stubGlobal("fetch", vi.fn(async () => response));

        await expect(fetchAtsBoard("greenhouse", "acme")).rejects.toThrow(/supera/);
        expect(blocks() * 1_000_000).toBeLessThan(MAX_JSON_BYTES + 4_000_000);
    });

    it("un JSON normal se lee igual que antes", async () => {
        const board = { jobs: [{ id: 7, title: "Full Stack Developer", absolute_url: "https://boards.greenhouse.io/acme/jobs/7", content: "<p>React y Node</p>" }] };
        vi.stubGlobal("fetch", vi.fn(async () => Response.json(board)));

        await expect(fetchAtsBoard("greenhouse", "acme")).resolves.toMatchObject({
            jobs: [expect.objectContaining({ externalId: "acme:7", description: "React y Node" })],
        });
    });
});

describe("redirecciones de los portales", () => {
    afterEach(() => vi.unstubAllGlobals());

    const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });
    const BOARD_URL = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";
    const board = { jobs: [{ id: 7, title: "Full Stack Developer", absolute_url: "https://boards.greenhouse.io/acme/jobs/7", content: "<p>React</p>" }] };
    /** Responde cada pedido con la respuesta que sigue en la lista y anota a qué dirección fue. */
    const stubFetch = (...responses: Response[]) => {
        const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
            async () => responses.shift() ?? new Response("sin respuesta", { status: 500 })
        );
        vi.stubGlobal("fetch", fetchMock);
        return fetchMock;
    };

    it("un pedido rechazado dice con qué estado respondió el portal", async () => {
        stubFetch(new Response("no", { status: 404, statusText: "Not Found" }));

        const error = await fetchAtsBoard("greenhouse", "acme").catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(HttpError);
        expect(error).toMatchObject({ status: 404, message: `404 Not Found (${BOARD_URL})` });
    });

    it("de un 404 o un 410 guarda qué dijo el portal, si es corto, y si vino de una redirección", async () => {
        const failure = async (...responses: Response[]) => {
            stubFetch(...responses);
            return fetchAtsBoard("greenhouse", "acme").catch((caught: unknown) => caught);
        };

        expect(await failure(new Response("no está", { status: 410 }))).toMatchObject({ status: 410, body: "no está", redirected: false });
        expect(await failure(redirect("/v2/boards/acme"), new Response("no está", { status: 404 }))).toMatchObject({ body: "no está", redirected: true });
        // Más que el tope: el pedido falla igual que siempre, sin el texto
        expect(await failure(new Response("x".repeat(5_000), { status: 404 }))).toMatchObject({ status: 404, body: "" });
        expect(await failure(new Response("caído", { status: 503 }))).toMatchObject({ status: 503, body: "" });
    });

    it("no deja que fetch siga las redirecciones por su cuenta", async () => {
        const fetchMock = stubFetch(Response.json(board));

        await fetchAtsBoard("greenhouse", "acme");

        expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
    });

    it("sigue una redirección que queda en el mismo sitio y por https", async () => {
        const fetchMock = stubFetch(redirect("/v2/boards/acme/jobs?content=true", 301), Response.json(board));

        await expect(fetchAtsBoard("greenhouse", "acme")).resolves.toMatchObject({ jobs: [expect.objectContaining({ externalId: "acme:7" })] });

        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([BOARD_URL, "https://boards-api.greenhouse.io/v2/boards/acme/jobs?content=true"]);
    });

    it("acepta que el sitio pase a la dirección con www (o la deje)", async () => {
        stubFetch(redirect("https://www.remoteok.example/api"), new Response("<p>ok</p>"));

        await expect(getText("https://remoteok.example/api")).resolves.toBe("<p>ok</p>");
    });

    it("no sigue una redirección a otro sitio", async () => {
        const fetchMock = stubFetch(redirect("https://169.254.169.254/latest/meta-data"), Response.json(board));

        await expect(fetchAtsBoard("greenhouse", "acme")).rejects.toThrow(/otro sitio/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("no sigue una redirección que parece del mismo sitio pero lleva a otro host", async () => {
        const fetchMock = stubFetch(redirect("https://boards-api.greenhouse.io@otro.example/v1"), Response.json(board));

        await expect(fetchAtsBoard("greenhouse", "acme")).rejects.toThrow(/otro sitio/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("no sigue una redirección que deja https", async () => {
        const fetchMock = stubFetch(redirect("http://ar.computrabajo.com/trabajo-de-programador"), new Response("<p>ok</p>"));

        await expect(getText("https://ar.computrabajo.com/trabajo-de-programador")).rejects.toThrow(/otro sitio/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("una redirección sin destino es un error del pedido", async () => {
        stubFetch(new Response(null, { status: 302 }));

        await expect(getText("https://ar.computrabajo.com/trabajo-de-programador")).rejects.toThrow(/Redirección/);
    });

    it("corta una cadena de redirecciones en vez de seguirla sin fin", async () => {
        const fetchMock = vi.fn(async () => redirect("/otra-vez"));
        vi.stubGlobal("fetch", fetchMock);

        await expect(getText("https://ar.computrabajo.com/trabajo-de-programador")).rejects.toThrow(/redirecciones/);
        // El pedido original y tres saltos
        expect(fetchMock).toHaveBeenCalledTimes(4);
    });
});

describe("cortar una búsqueda", () => {
    afterEach(() => vi.unstubAllGlobals());

    /** Como fetch: con la señal ya cortada no sale ningún pedido, y uno en vuelo se cae cuando se corta. */
    const abortable = (respond: (url: string) => Response | Promise<Response>) => {
        const sent: string[] = [];
        vi.stubGlobal(
            "fetch",
            vi.fn(async (url: string, init?: RequestInit) => {
                const signal = init?.signal;
                if (signal?.aborted) throw signal.reason;
                sent.push(url);
                return Promise.race([
                    Promise.resolve(respond(url)),
                    new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true })),
                ]);
            })
        );
        return sent;
    };

    it("un pedido en vuelo se cae cuando se corta la búsqueda que lo hizo", async () => {
        const controller = new AbortController();
        abortable(() => new Promise<Response>(() => undefined));

        const pending = fetchAtsBoard("greenhouse", "acme", controller.signal);
        controller.abort(new Error("cortada"));

        await expect(pending).rejects.toThrow("cortada");
    });

    it("después del corte no salen más pedidos de detalle", async () => {
        const controller = new AbortController();
        const sent = abortable(async (url) => {
            if (url.includes("/postings?")) return Response.json({ content: Array.from({ length: 40 }, (_, index) => ({ id: String(index) })) });
            if (url.endsWith("/postings/2")) controller.abort(new Error("cortada"));
            await new Promise((resolve) => setTimeout(resolve, 1));
            return Response.json({});
        });

        await fetchAtsBoard("smartrecruiters", "endava", controller.signal).catch(() => undefined);

        // La lista y los pocos detalles que ya habían salido juntos; los otros treinta y pico no se piden
        expect(sent.length).toBeLessThanOrEqual(6);
    });

    it("las páginas de Computrabajo también dejan de pedirse", async () => {
        const controller = new AbortController();
        controller.abort(new Error("cortada"));
        const sent = abortable(() => new Response("<p>ok</p>"));

        await expect(fetchAggregator("computrabajo", ["Full Stack Developer"], controller.signal)).rejects.toThrow("cortada");
        expect(sent).toEqual([]);
    });

    it("sin corte, el pedido sale con su propio tope de tiempo", async () => {
        const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ jobs: [] }));
        vi.stubGlobal("fetch", fetchMock);

        await fetchAtsBoard("greenhouse", "acme");

        expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
        expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(false);
    });
});

describe("pedidos a la vez", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("mapLimit respeta el tope y devuelve los resultados en orden", async () => {
        let running = 0;
        let peak = 0;
        const results = await mapLimit([5, 1, 4, 2, 3, 0], 2, async (value) => {
            peak = Math.max(peak, ++running);
            await new Promise((resolve) => setTimeout(resolve, value));
            running--;
            return value * 10;
        });

        expect(results).toEqual([50, 10, 40, 20, 30, 0]);
        expect(peak).toBe(2);
    });

    it("al mismo sitio no salen más que unos pocos pedidos a la vez, los pida quien los pida", async () => {
        const running = new Map<string, number>();
        const peak = new Map<string, number>();
        vi.stubGlobal(
            "fetch",
            vi.fn(async (url: string) => {
                const host = new URL(url).hostname;
                running.set(host, (running.get(host) ?? 0) + 1);
                peak.set(host, Math.max(peak.get(host) ?? 0, running.get(host)!));
                await new Promise((resolve) => setTimeout(resolve, 2));
                running.set(host, running.get(host)! - 1);
                return new Response("<p>ok</p>");
            })
        );

        // Varias búsquedas corriendo juntas (los perfiles del cron, una prueba de filtros) le piden al mismo portal
        const pages = await Promise.all([
            ...Array.from({ length: HOST_CONCURRENCY * 3 }, (_, index) => getText(`https://ar.computrabajo.com/pagina-${index}`)),
            ...Array.from({ length: 5 }, (_, index) => getText(`https://otro-portal.example/pagina-${index}`)),
        ]);

        expect(pages).toHaveLength(HOST_CONCURRENCY * 3 + 5);
        expect(new Set(pages)).toEqual(new Set(["<p>ok</p>"]));
        expect(peak.get("ar.computrabajo.com")).toBe(HOST_CONCURRENCY);
        // Cada sitio tiene su propio tope: uno lento no frena a los demás
        expect(peak.get("otro-portal.example")).toBe(5);
    });

    it("un pedido que falla le deja el lugar al que sigue", async () => {
        const fetchMock = vi.fn(async (url: string) => {
            await new Promise((resolve) => setTimeout(resolve, 1));
            if (url.includes("/falla-")) throw new Error("caído");
            return new Response("<p>ok</p>");
        });
        vi.stubGlobal("fetch", fetchMock);

        const failures = await Promise.allSettled(
            Array.from({ length: HOST_CONCURRENCY * 2 }, (_, index) => getText(`https://ar.computrabajo.com/falla-${index}`))
        );

        expect(failures.every((outcome) => outcome.status === "rejected")).toBe(true);
        await expect(getText("https://ar.computrabajo.com/pagina")).resolves.toBe("<p>ok</p>");
    });

    it("SmartRecruiters pide los detalles de a pocos, no los 40 juntos", async () => {
        let running = 0;
        let peak = 0;
        const posting = (id: string) => ({
            id,
            name: "Full Stack Developer",
            postingUrl: `https://jobs.smartrecruiters.com/Endava/${id}`,
            jobAd: { sections: { jobDescription: { text: "<p>React</p>" } } },
        });
        vi.stubGlobal(
            "fetch",
            vi.fn(async (url: string) => {
                if (url.includes("/postings?")) return Response.json({ content: Array.from({ length: 60 }, (_, index) => ({ id: String(index) })) });
                peak = Math.max(peak, ++running);
                await new Promise((resolve) => setTimeout(resolve, 2));
                running--;
                const id = url.split("/").pop()!;
                // Un detalle que falla no tira abajo el resto
                return id === "3" ? new Response("no", { status: 500 }) : Response.json(posting(id));
            })
        );

        const { jobs } = await fetchAtsBoard("smartrecruiters", "endava");

        expect(jobs.map((job) => job.externalId)).toEqual(Array.from({ length: 40 }, (_, index) => `endava:${index}`).filter((id) => id !== "endava:3"));
        expect(peak).toBeGreaterThan(1);
        expect(peak).toBeLessThanOrEqual(5);
    });
});

describe("lo que publica hoy un board", () => {
    afterEach(() => vi.unstubAllGlobals());

    const respond = (body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
    const greenhouseJob = (id: number, content: string | null) => ({
        id, title: "Full Stack Developer", absolute_url: `https://boards.greenhouse.io/acme/jobs/${id}`, content,
    });

    it("una respuesta sin la forma esperada es un error del board, no una lista vacía", async () => {
        for (const body of [{}, { error: "rate limited" }, { jobs: "no" }, null]) {
            respond(body);
            await expect(fetchAtsBoard("greenhouse", "acme")).rejects.toThrow("Respuesta inesperada de Greenhouse");
            await expect(fetchAtsBoard("ashby", "acme")).rejects.toThrow("Respuesta inesperada de Ashby");
            await expect(fetchAtsBoard("workable", "acme")).rejects.toThrow("Respuesta inesperada de Workable");
            await expect(fetchAtsBoard("lever", "acme")).rejects.toThrow("Respuesta inesperada de Lever");
            await expect(fetchAtsBoard("smartrecruiters", "acme")).rejects.toThrow("Respuesta inesperada de SmartRecruiters");
        }
    });

    it("una lista vacía con la forma esperada es un board sin ofertas", async () => {
        respond({ jobs: [], meta: { total: 0 } });
        await expect(fetchAtsBoard("greenhouse", "acme")).resolves.toEqual({ jobs: [], openIds: [] });

        respond([]);
        await expect(fetchAtsBoard("lever", "acme")).resolves.toEqual({ jobs: [], openIds: [] });
    });

    it("informa todo lo que el ATS publica, también lo que no se pudo leer", async () => {
        // La 8 no trae descripción: no sirve como oferta, pero sigue publicada
        respond({ jobs: [greenhouseJob(7, "<p>React y Node</p>"), greenhouseJob(8, null)], meta: { total: 2 } });

        const listing = await fetchAtsBoard("greenhouse", "acme");

        expect(listing.jobs.map((job) => job.externalId)).toEqual(["acme:7"]);
        expect(listing.openIds).toEqual(["acme:7", "acme:8"]);
    });

    it("cada ATS identifica sus publicaciones con su propio campo", async () => {
        respond([{ id: "ab", text: "PM" }]);
        expect((await fetchAtsBoard("lever", "beta")).openIds).toEqual(["beta:ab"]);

        respond({ jobs: [{ id: "x1", title: "Eng" }] });
        expect((await fetchAtsBoard("ashby", "c")).openIds).toEqual(["c:x1"]);

        respond({ name: "Acme", jobs: [{ shortcode: "A1B2", title: "Eng" }] });
        expect((await fetchAtsBoard("workable", "acme")).openIds).toEqual(["acme:A1B2"]);
    });

    it("si el ATS avisa que hay más publicaciones que las que mandó, la lista no vale como completa", async () => {
        respond({ jobs: [greenhouseJob(7, "<p>React</p>")], meta: { total: 2 } });

        await expect(fetchAtsBoard("greenhouse", "acme")).resolves.toMatchObject({ jobs: [{ externalId: "acme:7" }], openIds: null });
    });

    it("una publicación sin id deja la lista como incompleta", async () => {
        respond({ jobs: [greenhouseJob(7, "<p>React</p>"), { title: "Sin id" }] });

        await expect(fetchAtsBoard("greenhouse", "acme")).resolves.toMatchObject({ openIds: null });
    });

    describe("SmartRecruiters", () => {
        const posting = (id: string) => ({
            id,
            name: "Full Stack Developer",
            postingUrl: `https://jobs.smartrecruiters.com/Endava/${id}`,
            jobAd: { sections: { jobDescription: { text: "<p>React</p>" } } },
        });
        const stub = (list: unknown, failing: string[] = []) =>
            vi.stubGlobal(
                "fetch",
                vi.fn(async (url: string) => {
                    if (url.includes("/postings?")) return Response.json(list);
                    const id = url.split("/").pop()!;
                    return failing.includes(id) ? new Response("no", { status: 429 }) : Response.json(posting(id));
                })
            );
        const content = (count: number) => Array.from({ length: count }, (_, index) => ({ id: String(index) }));

        it("lo publicado es lo que dice la lista, aunque falle un detalle o haya más de 40", async () => {
            stub({ content: content(60), totalFound: 60 }, ["3", "5"]);

            const listing = await fetchAtsBoard("smartrecruiters", "endava");

            expect(listing.jobs).toHaveLength(38);
            expect(listing.openIds).toEqual(Array.from({ length: 60 }, (_, index) => `endava:${index}`));
        });

        it("si hay más publicaciones que las que entran en un pedido, la lista no vale como completa", async () => {
            stub({ content: content(100), totalFound: 250 });
            expect((await fetchAtsBoard("smartrecruiters", "endava")).openIds).toBeNull();

            // Sin el total, una página llena tampoco alcanza para saberlo
            stub({ content: content(100) });
            expect((await fetchAtsBoard("smartrecruiters", "endava")).openIds).toBeNull();
        });
    });
});

describe("HiringRoom", () => {
    afterEach(() => vi.unstubAllGlobals());

    const fixture = (name: string) => readFileSync(path.join(__dirname, "fixtures", name), "utf8");
    const URL_ = "https://fravega.hiringroom.com/jobs";
    // La fixture es la segunda página de un portal de tres avisos: acá es la única
    const list = fixture("hiringroom-list-2.json").replace('"total_vacancies": 3', '"total_vacancies": 1').replaceAll("Hace 2 años", "Hoy");

    it("la empresa es un subdominio: en minúsculas y sin puntos ni guiones bajos", () => {
        expect(parseAtsBoard("HiringRoom:Fravega")).toEqual({ source: "hiringroom", board: "fravega", key: "hiringroom:fravega" });
        expect(parseAtsBoard("hiringroom:coca-colafemsa")?.board).toBe("coca-colafemsa");
        for (const name of ["acme.evil.com", "acme_x", "-acme", "acme@eu", "www", "App", "api", "blog", "x".repeat(64)]) {
            expect(parseAtsBoard(`hiringroom:${name}`), name).toBeNull();
        }
    });

    it("pide el portal, la lista como formulario y el detalle, sin salir del subdominio", async () => {
        const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
            // El diseño nuevo redirige dentro del mismo sitio
            if (url === URL_) return new Response(null, { status: 302, headers: { location: "/portal" } });
            if (url.includes("/getVacanciesForPortal/")) return new Response(list);
            return new Response(url.includes("/get_vacancy/") ? fixture("hiringroom-vacancy.html") : "<html></html>");
        });
        vi.stubGlobal("fetch", fetchMock);

        const listing = await fetchAtsBoard("hiringroom", "Fravega");

        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
            URL_,
            "https://fravega.hiringroom.com/portal",
            `${URL_}/getVacanciesForPortal/1`,
            `${URL_}/get_vacancy/66708149410915a44e5d9e93`,
        ]);
        expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: "POST", body: "selectedPage=1&typePortal=external", redirect: "manual" });
        expect(listing.openIds).toEqual(["fravega:66708149410915a44e5d9e93"]);
        expect(listing.jobs).toEqual([expect.objectContaining({ source: "hiringroom", title: "Service Manager", company: "fravega" })]);
    });

    it("un portal apagado da un 404 como en los demás ATS; uno que manda a otro sitio, no", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 404 })));
        await expect(fetchAtsBoard("hiringroom", "fravega")).rejects.toMatchObject({ status: 404 });

        vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://www.hiringroom.com/" } })));
        await expect(fetchAtsBoard("hiringroom", "fravega")).rejects.toThrow(/otro sitio/);
    });

    it("todas las empresas cuentan para el mismo tope de pedidos a la vez: es un solo sitio", async () => {
        let running = 0;
        let peak = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => {
                peak = Math.max(peak, ++running);
                await new Promise((resolve) => setTimeout(resolve, 1));
                running--;
                return new Response("ok");
            })
        );

        await Promise.all(Array.from({ length: HOST_CONCURRENCY * 2 }, (_, index) => getText(`https://empresa${index}.hiringroom.com/jobs`)));

        expect(peak).toBe(HOST_CONCURRENCY);
    });
});

describe("empresas de Lever en Europa", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("el sufijo @eu es parte de la identidad y se normaliza a minúsculas", () => {
        expect(parseAtsBoard("lever:acme@eu")?.key).toBe("lever:acme@eu");
        expect(parseAtsBoard(" Lever:Acme@EU ")).toEqual({ source: "lever", board: "Acme@eu", key: "lever:acme@eu" });
        expect(parseAtsBoard("lever:acme")?.key).toBe("lever:acme");
    });

    it("el sufijo solo vale en Lever y es el único que se admite", () => {
        for (const value of ["ashby:acme@eu", "greenhouse:acme@eu", "workable:acme@eu", "smartrecruiters:acme@eu"]) {
            expect(parseAtsBoard(value)).toBeNull();
        }
        for (const value of ["lever:@eu", "lever:acme@us", "lever:acme@eu@eu", "lever:acme@evil.com", "lever:acme@"]) {
            expect(parseAtsBoard(value)).toBeNull();
        }
    });

    it("pide a la API europea sin el sufijo y lo conserva en la identidad, no en el nombre de la empresa", async () => {
        const posting = { id: "AbC-1", text: "Full Stack Developer", hostedUrl: "https://jobs.eu.lever.co/Acme/AbC-1", descriptionPlain: "React" };
        const fetchMock = vi.fn<typeof fetch>(async () => Response.json([posting]));
        vi.stubGlobal("fetch", fetchMock);

        const listing = await fetchAtsBoard("lever", "Acme@eu");

        expect(fetchMock.mock.calls[0][0]).toBe("https://api.eu.lever.co/v0/postings/Acme?mode=json");
        expect(listing.jobs).toEqual([expect.objectContaining({ externalId: "acme@eu:AbC-1", company: "Acme" })]);
        expect(listing.openIds).toEqual(["acme@eu:AbC-1"]);
    });
});

describe("postTo", () => {
    afterEach(() => vi.unstubAllGlobals());

    const URL_ = "https://www.bumeran.com.ar/api/avisos/searchV2";
    const stubFetch = (...responses: Response[]) => {
        const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => responses.shift()!);
        vi.stubGlobal("fetch", fetchMock);
        return fetchMock;
    };
    const redirect = (status: number, location: string) => new Response(null, { status, headers: { location } });

    it("manda JSON con las cabeceras pedidas y el User-Agent de siempre", async () => {
        const fetchMock = stubFetch(Response.json({ ok: 1 }));

        await expect(postTo(URL_, { json: { query: "react" } }, { "x-site-id": "BMAR" })).resolves.toEqual({ ok: 1 });

        const [, init] = fetchMock.mock.calls[0];
        expect(init).toMatchObject({ method: "POST", body: '{"query":"react"}', redirect: "manual" });
        expect(init?.headers).toEqual({
            "User-Agent": "KeyWords job tracker (+https://kwtools.vercel.app)",
            Accept: "application/json",
            "Content-Type": "application/json",
            "x-site-id": "BMAR",
        });
    });

    it("manda un formulario codificado", async () => {
        const fetchMock = stubFetch(Response.json([]));

        await postTo(URL_, { form: { q: "a b&c" } });

        const [, init] = fetchMock.mock.calls[0];
        expect(init?.body).toBe("q=a+b%26c");
        expect(init?.headers).toMatchObject({ "Content-Type": "application/x-www-form-urlencoded" });
    });

    it("una respuesta demasiado grande falla", async () => {
        stubFetch(new Response("{}", { headers: { "content-length": String(MAX_JSON_BYTES + 1) } }));

        await expect(postTo(URL_, { json: {} })).rejects.toThrow(/supera/);
    });

    it("una redirección a otro sitio falla sin pedirlo", async () => {
        const fetchMock = stubFetch(redirect(307, "https://www.zonajobs.com.ar/api"));

        await expect(postTo(URL_, { json: {} })).rejects.toThrow(/otro sitio/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("dentro del sitio sigue un 307 con el mismo cuerpo, pero no un 302, que lo perdería", async () => {
        const followed = stubFetch(redirect(307, "/api/v2"), Response.json({ ok: 2 }));
        await expect(postTo(URL_, { json: { a: 1 } })).resolves.toEqual({ ok: 2 });
        expect(followed.mock.calls[1][1]).toMatchObject({ method: "POST", body: '{"a":1}' });

        const stopped = stubFetch(redirect(302, "/api/v2"));
        await expect(postTo(URL_, { json: {} })).rejects.toThrow(/Redirección/);
        expect(stopped).toHaveBeenCalledTimes(1);
    });

    it("un estado de error es un HttpError", async () => {
        stubFetch(new Response("", { status: 403 }));

        await expect(postTo(URL_, { json: {} })).rejects.toMatchObject({ status: 403 });
    });
});

describe("Bumeran y ZonaJobs como fuente", () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("es una sola fuente que busca por puesto", () => {
        expect(AGGREGATOR_SOURCES).toContain("bumeran");
        expect(SEARCH_BY_TERM_SOURCES.has("bumeran")).toBe(true);
        expect(SOURCE_LABELS.bumeran).toBe("Bumeran y ZonaJobs");
    });

    it("pide la lista y el detalle y pasa por los mismos recortes que las demás", async () => {
        vi.useFakeTimers({ now: new Date("2026-10-29T12:00:00.000Z") });
        const card = { id: 5, titulo: "T".repeat(900), empresa: "Acme", fechaHoraPublicacion: "28-10-2026 10:00:00" };
        const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
            Response.json(url.includes("/searchV2") ? { content: [card] } : { aviso: { estado: "activo", descripcion: "<p>React</p>" } })
        );
        vi.stubGlobal("fetch", fetchMock);

        const pending = fetchAggregator("bumeran", ["Full Stack Developer"], undefined, { wantsTitle: () => true });
        await vi.advanceTimersByTimeAsync(5_000);
        const jobs = await pending;

        expect(jobs).toHaveLength(1);
        expect(jobs[0].title).toHaveLength(200);
        expect(jobs[0].description).toBe("React");
        expect(fetchMock.mock.calls[1][1]?.headers).toEqual({
            "User-Agent": "KeyWords job tracker (+https://kwtools.vercel.app)",
            Accept: "application/json",
            "x-site-id": "BMAR",
            Referer: "https://www.bumeran.com.ar/empleos.html",
        });
    });

    it("sin el filtro de puestos no pide nada", async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);

        await expect(fetchAggregator("bumeran", ["Full Stack Developer"])).rejects.toThrow(/puestos/);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
