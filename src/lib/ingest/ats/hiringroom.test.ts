import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_WORK_MODES, checkEligibility, type WorkMode } from "../eligibility";
import { requirementsSection } from "../stack";
import { fetchHiringRoom, hiringRoomAgeDays, parseHiringRoomCompany, parseHiringRoomPage, parseHiringRoomVacancy, type HiringRoomRequest } from "./hiringroom";

const fixture = (name: string) => readFileSync(path.join(__dirname, "..", "fixtures", name), "utf8");
const page1 = JSON.parse(fixture("hiringroom-list-1.json"));
const page2 = JSON.parse(fixture("hiringroom-list-2.json"));
const vacancy = fixture("hiringroom-vacancy.html");
const emptyVacancy = fixture("hiringroom-vacancy-empty.html");

/** Un id con la forma de los de HiringRoom. */
const id = (n: number) => n.toString(16).padStart(24, "0");
const CARD: string = page2.data.htmlContent;
interface CardFields {
    title?: string;
    mode?: string;
    level?: string;
    age?: string;
}
/** La tarjeta real de la fixture con otros datos: el marcado es el del sitio. */
const card = (n: number, { title = "Full Stack Developer", mode = "Presencial", level = "Semi Senior", age = "Hace 3 días" }: CardFields = {}) =>
    CARD.replace(/[0-9a-f]{24}/, id(n))
        .replace("Service Manager", title)
        .replaceAll("Presencial", mode)
        .replaceAll("Semi Senior", level)
        .replaceAll("Hace 2 años", age);
const page = (cards: string[], total: number | null = cards.length) => ({
    result: "success",
    data: { htmlContent: cards.join("\n"), total_vacancies: total },
});

const httpError = (status: number) => Object.assign(new Error(`${status}`), { status });

/** Un portal de mentira: las páginas del paginador en orden y qué responde cada aviso. */
function portal(pages: unknown[], detail: (id: string) => string | Error = () => vacancy, home: string | Error = "<html></html>") {
    const sent: string[] = [];
    const reply = async (value: unknown) => {
        if (value instanceof Error) throw value;
        return value;
    };
    const request: HiringRoomRequest = {
        get: vi.fn(async (url: string) => {
            sent.push(`GET ${url}`);
            await new Promise((resolve) => setTimeout(resolve, 0));
            return (await reply(url.endsWith("/jobs") ? home : detail(url.split("/").pop()!))) as string;
        }),
        post: vi.fn(async (url: string, form: Record<string, string>) => {
            sent.push(`POST ${url} ${new URLSearchParams(form)}`);
            return reply(pages[Number(form.selectedPage) - 1] ?? page([], 0));
        }),
    };
    return { request, sent, details: () => sent.filter((line) => line.includes("/get_vacancy/")).map((line) => parseInt(line.split("/").pop()!, 16)) };
}

describe("parseHiringRoomPage", () => {
    it("lee las tarjetas, con las etiquetas una sola vez aunque vengan dos", () => {
        expect(parseHiringRoomPage(page1)).toEqual({
            total: 3,
            cards: [
                {
                    id: "66984666bb7169324800e116",
                    title: "Analista de monitoreo JR - Temporal 2 meses",
                    location: "Surquillo, Lima, Peru",
                    workMode: "Presencial",
                    seniority: "Junior",
                    ageDays: 730,
                },
                {
                    id: "6675a00fc0bd43544f2ce222",
                    title: "Data Engineer",
                    location: "Miraflores, Lima, Peru",
                    workMode: "Presencial",
                    seniority: "Semi Senior",
                    ageDays: 730,
                },
            ],
        });
    });

    it("una tarjeta sin etiquetas las deja en null, sin tomar las de la siguiente", () => {
        const bare = `<a href="/jobs/get_vacancy/${id(1)}"><h4 class="name__vacancy">Dev &amp; Ops</h4></a>`;

        const { cards } = parseHiringRoomPage(page([bare, card(2)]));

        expect(cards[0]).toEqual({ id: id(1), title: "Dev & Ops", location: null, workMode: null, seniority: null, ageDays: null });
        expect(cards[1].workMode).toBe("Presencial");
    });

    it("una respuesta sin la forma esperada es un error, no una lista vacía", () => {
        const { htmlContent } = page2.data;
        for (const data of [
            null,
            [],
            {},
            { result: "error", data: { htmlContent, total_vacancies: 1 } },
            { result: "success", data: { htmlContent, total_vacancies: null } },
            { result: "success", data: { total_vacancies: 1 } },
        ]) {
            expect(() => parseHiringRoomPage(data)).toThrow("Respuesta inesperada de HiringRoom");
        }
    });

    it("sin avisos es una lista vacía", () => {
        expect(parseHiringRoomPage(page([]))).toEqual({ cards: [], total: 0 });
    });
});

describe("hiringRoomAgeDays", () => {
    it.each([
        ["Hoy", 0],
        ["Hace 5 horas", 0],
        ["Hace unos segundos", 0],
        ["Hace unos minutos", 0],
        ["Hace unas horas", 0],
        ["Hace un momento", 0],
        ["Hace un minuto", 0],
        ["Ayer", 1],
        ["Hace 1 día", 1],
        ["Hace 3 días", 3],
        ["Hace una semana", 7],
        ["Hace 2 semanas", 14],
        ["Hace un mes", 30],
        ["Hace 7 meses", 210],
        ["Hace 2 años", 730],
        ["30+ días", null],
        ["Hace unos días", null],
        ["Hace unos meses", null],
        ["", null],
    ])("%j → %j", (text, days) => {
        expect(hiringRoomAgeDays(text)).toBe(days);
    });
});

describe("parseHiringRoomVacancy", () => {
    it("junta las secciones con su encabezado, en texto plano", () => {
        const { text } = parseHiringRoomVacancy(vacancy)!;

        expect(text).toMatch(/^Descripción del puesto\nBuscamos Ejecutivos de Cuentas/);
        expect(text).toContain("• Conocimiento en metodologías de venta consultiva");
        expect(text.indexOf("Requisitos")).toBeLessThan(text.indexOf("Beneficios"));
        expect(requirementsSection(text)).toMatch(/^Requisitos\n¿Qué esperamos de vos\?/);
        // Lo que está fuera de las secciones no es el aviso
        expect(text).not.toMatch(/Postularse|Universitario|[<>]|&[a-z]+;/);
    });

    it('"Postulación en base", sin texto, da vacío; una página que no es un aviso, null', () => {
        expect(parseHiringRoomVacancy(emptyVacancy)?.text).toBe("");
        expect(parseHiringRoomVacancy("<html><body><p>Página no encontrada</p></body></html>")).toBeNull();
        expect(parseHiringRoomVacancy("<style>.job-description-content{margin:0}</style><div>Error</div>")).toBeNull();
    });

    it("un div adentro de la descripción no la corta", () => {
        const html = '<h6>Requisitos</h6><div class="job-description-content"><div>React</div><p>Node</p></div><div>Pie</div>';
        expect(parseHiringRoomVacancy(html)?.text).toBe("Requisitos\nReact\nNode");
    });
});

describe("parseHiringRoomCompany", () => {
    const page = (title: string) => `<html><head><title>${title}</title></head><body></body></html>`;

    it("lee el nombre del título de la página del aviso", () => {
        expect(parseHiringRoomCompany(vacancy, "Account Executive (Hunter) - España")).toBe("emBlue");
        // Un "en" o dos puntos en el puesto o en la empresa no confunden
        const title = "Analista en Datos: SQL & BI";
        expect(parseHiringRoomCompany(page("Nuevas oportunidades de empleo: Analista en Datos: SQL &amp; BI en Banco en L&iacute;nea"), title)).toBe("Banco en Línea");
    });

    it.each([
        ["el de otro aviso", "Empleos: Contador en Acme"],
        ["sin empresa", "Empleos: Dev en "],
        ["sin lo de adelante", "Dev en Acme"],
        ["solo el puesto", "Empleos: Dev"],
        ["una empresa larguísima", `Empleos: Dev en ${"x".repeat(101)}`],
        ["vacío", ""],
    ])("si no tiene esa forma no adivina: %s", (_, title) => {
        expect(parseHiringRoomCompany(page(title), "Dev")).toBeNull();
        expect(parseHiringRoomCompany("<p>sin título</p>", "Dev")).toBeNull();
    });
});

describe("textos armados para trabar la lectura", () => {
    it.each(["<div", '<div class="', "job-description-content", '<div class="job-description-content">', "<h6", "<h6>", "</div>", "<a href=", "<title>", "<title"])(
        "%j repetido se lee en tiempo lineal",
        (piece) => {
            const html = piece.repeat(Math.ceil(3_000_000 / piece.length));
            const started = performance.now();
            parseHiringRoomVacancy(html);
            parseHiringRoomCompany(html, "Dev");
            parseHiringRoomPage(page([html], 0));
            expect(performance.now() - started).toBeLessThan(3_000);
        }
    );

    it("una lista con muchísimas tarjetas sin cerrar también", () => {
        const started = performance.now();
        parseHiringRoomPage(page([`<a href="/jobs/get_vacancy/${id(1)}">`.repeat(60_000)], 0));
        expect(performance.now() - started).toBeLessThan(3_000);
    });
});

describe("fetchHiringRoom", () => {
    const BASE = "https://acme.hiringroom.com/jobs";

    it("mira el portal, recorre las páginas hasta el total y pide los detalles", async () => {
        const { request, sent } = portal([page([card(1), card(2)], 3), page([card(3)], 3)]);

        const listing = await fetchHiringRoom("Acme", request);

        expect(sent.slice(0, 3)).toEqual([
            `GET ${BASE}`,
            `POST ${BASE}/getVacanciesForPortal/1 selectedPage=1&typePortal=external`,
            `POST ${BASE}/getVacanciesForPortal/2 selectedPage=2&typePortal=external`,
        ]);
        expect(sent).toHaveLength(6);
        expect(listing.openIds).toEqual([1, 2, 3].map((n) => `acme:${id(n)}`));
        expect(listing.jobs).toHaveLength(3);
        expect(listing.jobs[0]).toEqual({
            source: "hiringroom",
            externalId: `acme:${id(1)}`,
            title: "Full Stack Developer",
            company: "acme",
            url: `${BASE}/get_vacancy/${id(1)}`,
            applyUrl: null,
            // El aviso real trae un espacio de ancho cero
            description: { text: expect.stringContaining("metodologías de venta consultiva"), findings: [expect.objectContaining({ kind: "INVISIBLE_CHARS" })] },
            location: "Presencial · Miraflores, Lima, Peru",
            seniorityHint: "SEMI_SENIOR",
        });
    });

    it("la modalidad va en el lugar: la elige la empresa, no es una pista", async () => {
        const { request } = portal([page([card(1, { mode: "Remoto" }), card(2, { mode: "Híbrido" }), card(3, { mode: "Presencial" }), card(4, { mode: "Otra" })])]);

        const { jobs } = await fetchHiringRoom("acme", request);

        expect(jobs.map((job) => job.location)).toEqual([
            "Remoto desde Miraflores, Lima, Peru",
            "Híbrido · Miraflores, Lima, Peru",
            "Presencial · Miraflores, Lima, Peru",
            "Miraflores, Lima, Peru",
        ]);
        for (const job of jobs) expect(job).not.toHaveProperty("workModeHint");
    });

    it('un aviso presencial con "Home Office" en los beneficios se descarta por presencial, no pasa por remoto', async () => {
        const reasons = async (place: string, workModes: WorkMode[]) => {
            const { request } = portal([page([card(1).replaceAll("Miraflores, Lima, Peru", place)])]);
            const [job] = (await fetchHiringRoom("acme", request)).jobs;
            expect(job.description.text).toContain("FlexTime y Home Office");
            const rules = { workModes, seniorityPolicy: "ANY", minScore: 0, minRelocationSalaryUsd: null } as const;
            return checkEligibility({ ...job, description: job.description.text, seniority: null }, rules).blockers.filter((reason) => !/italiano/.test(reason));
        };

        expect(await reasons("CABA, Buenos Aires, Argentina", DEFAULT_WORK_MODES)).toEqual(["Presencial"]);
        expect(await reasons("CABA, Buenos Aires, Argentina", ["ONSITE"])).toEqual([]);
        expect(await reasons("Rosario, Santa Fe, Argentina", ["ONSITE"])).toEqual(["Presencial fuera de Buenos Aires"]);
        expect(await reasons("Miraflores, Lima, Peru", ["ONSITE"])).toEqual(["Solo para Miraflores, Lima, Peru"]);
    });

    it("la empresa es la del título de la página, la misma para todos sus avisos", async () => {
        const named = vacancy.replace(/<title>.*<\/title>/, "<title>Nuevas oportunidades de empleo: Full Stack Developer en El Cronista</title>");
        const cards = [page([card(1), card(2), card(3)])];

        const { jobs } = await fetchHiringRoom("cronista", portal(cards, (vacancyId) => (vacancyId === id(2) ? named : vacancy)).request);
        const unnamed = await fetchHiringRoom("cronista", portal(cards).request);

        expect(jobs.map((job) => job.company)).toEqual(["El Cronista", "El Cronista", "El Cronista"]);
        expect(jobs[0].externalId).toBe(`cronista:${id(1)}`);
        expect(unnamed.jobs.map((job) => job.company)).toEqual(["cronista", "cronista", "cronista"]);
    });

    const titled = (company: string) =>
        vacancy.replace(/<title>.*<\/title>/, `<title>Nuevas oportunidades de empleo: Full Stack Developer en ${company}</title>`);

    it("el nombre sale del primer aviso de la lista que se puede leer, no del que contestó antes", async () => {
        // Se piden primero los más nuevos: el segundo de la lista sale y contesta antes
        const { request } = portal([page([card(1, { age: "Hace 3 días" }), card(2, { age: "Hoy" })])]);
        const get = async (url: string) => {
            if (url.endsWith("/jobs")) return "";
            const first = url.endsWith(id(1));
            await new Promise((resolve) => setTimeout(resolve, first ? 5 : 0));
            return titled(first ? "Primera SA" : "Segunda SA");
        };

        const { jobs } = await fetchHiringRoom("acme", { ...request, get });

        expect(jobs.map((job) => job.company)).toEqual(["Primera SA", "Primera SA"]);
    });

    it("sin ningún título legible usa el nombre del directorio y, si no lo tiene o no carga, el subdominio", async () => {
        const companyWith = async (directoryName: HiringRoomRequest["directoryName"], html = vacancy) => {
            const { request } = portal([page([card(1)])], () => html);
            return (await fetchHiringRoom("Acme", { ...request, directoryName })).jobs[0].company;
        };
        const directory = vi.fn(async () => "Acme del Directorio");

        expect(await companyWith(directory)).toBe("Acme del Directorio");
        expect(directory).toHaveBeenCalledWith("acme");
        expect(await companyWith(async () => null)).toBe("acme");
        expect(await companyWith(async () => Promise.reject(new Error("no carga")))).toBe("acme");
        // El del aviso manda
        expect(await companyWith(directory, titled("Acme del Aviso"))).toBe("Acme del Aviso");
    });

    it("toma el nivel solo si es un nivel; las jefaturas no", async () => {
        const levels = ["Junior", "Primer empleo", "Semi Senior", "Senior", "Jefe", "Gerencia"];
        const { request } = portal([page(levels.map((level, index) => card(index, { level })))]);

        const { jobs } = await fetchHiringRoom("acme", request);

        expect(jobs.map((job) => job.seniorityHint)).toEqual(["JUNIOR", "JUNIOR", "SEMI_SENIOR", "SENIOR", undefined, undefined]);
    });

    it("con el portal apagado propaga el 404 y no lista nada", async () => {
        const { request, sent } = portal([page([card(1)])], () => httpError(404), httpError(404));

        await expect(fetchHiringRoom("acme", request)).rejects.toMatchObject({ status: 404 });
        expect(sent).toEqual([`GET ${BASE}`]);
    });

    it("un 404 del paginador con el portal prendido no dice que la empresa no exista", async () => {
        const error = await fetchHiringRoom("acme", portal([httpError(404)]).request).catch((reason: unknown) => reason);

        expect(error).toBeInstanceOf(Error);
        expect(error).not.toHaveProperty("status");
    });

    it("otro error en la primera página se propaga tal cual", async () => {
        await expect(fetchHiringRoom("acme", portal([httpError(500)]).request)).rejects.toMatchObject({ status: 500 });
    });

    it.each([httpError(500), httpError(404), { result: "error" }])("si falla otra página usa lo leído, avisa y la lista no vale como completa", async (reply) => {
        const listing = await fetchHiringRoom("acme", portal([page([card(1)], 2), reply]).request);

        expect(listing.jobs).toHaveLength(1);
        expect(listing).toMatchObject({ openIds: null, warning: "no se pudo leer entera la lista de avisos", outOfTime: false });
    });

    it("una página que no suma nada corta: usa lo leído y la lista no vale como completa", async () => {
        const { request, sent } = portal([page([card(1), card(2)], 5), page([card(2), card(1)], 5), page([card(3)], 5)]);

        const listing = await fetchHiringRoom("acme", request);

        expect(sent.filter((line) => line.startsWith("POST"))).toHaveLength(2);
        expect(listing.jobs).toHaveLength(2);
        expect(listing.openIds).toBeNull();
    });

    it("lee hasta 10 páginas y hasta 40 detalles", async () => {
        const pages = Array.from({ length: 12 }, (_, p) => page(Array.from({ length: 20 }, (_, c) => card(p * 20 + c)), 240));
        const { request, sent, details } = portal(pages);

        const listing = await fetchHiringRoom("acme", request);

        expect(sent.filter((line) => line.startsWith("POST"))).toHaveLength(10);
        expect(details()).toHaveLength(40);
        expect(listing.openIds).toBeNull();
    });

    it("si el portal dice que hay avisos y no se reconoce ninguno, es un error", async () => {
        await expect(fetchHiringRoom("acme", portal([page(["<p>otro diseño</p>"], 7)]).request)).rejects.toThrow("Respuesta inesperada");
    });

    it("una empresa sin avisos es una lista completa y vacía", async () => {
        await expect(fetchHiringRoom("acme", portal([page([])]).request)).resolves.toEqual({ jobs: [], openIds: [] });
    });

    it("los de más de 90 días no se piden pero siguen publicados; primero los más nuevos y al final los que no tienen fecha", async () => {
        const { request, details } = portal([
            page([
                card(1, { age: "Hace 7 meses" }),
                card(2, { age: "Sin fecha" }),
                card(3, { age: "Hace 3 meses" }),
                card(4, { age: "Hace 4 meses" }),
                card(5, { age: "Hoy" }),
                card(6, { age: "Hace 2 semanas" }),
            ]),
        ]);

        const listing = await fetchHiringRoom("acme", request);

        expect(details()).toEqual([5, 6, 3, 2]);
        expect(listing.openIds).toHaveLength(6);
    });

    it("primero los de los puestos del perfil, después los que puede querer otro, y los de ningún puesto no se piden", async () => {
        const { request, details } = portal([
            page([
                card(1, { title: "Cajero", age: "Hoy" }),
                card(2, { title: "QA Tester", age: "Hoy" }),
                card(3, { title: "Full Stack", age: "Hace 1 mes" }),
                card(4, { title: "Full Stack", age: "Hace 8 días" }),
            ]),
        ]);
        const titleInterest = async (title: string) => (title === "Full Stack" ? "MINE" : title === "Cajero" ? "NONE" : "OTHERS");

        const listing = await fetchHiringRoom("acme", { ...request, titleInterest });

        expect(details()).toEqual([4, 3, 2]);
        expect(listing.openIds).toHaveLength(4);
        expect(listing).not.toHaveProperty("warning");
    });

    it("en una empresa grande, un aviso del puesto de hace un mes entra en los 40", async () => {
        const cards = Array.from({ length: 60 }, (_, n) => card(n, n === 59 ? { title: "Full Stack", age: "Hace 1 mes" } : { title: "QA", age: "Hoy" }));
        const { request, details } = portal([page(cards)]);

        await fetchHiringRoom("acme", { ...request, titleInterest: async (title) => (title === "Full Stack" ? "MINE" : "OTHERS") });

        expect(details()).toHaveLength(40);
        expect(details()[0]).toBe(59);
    });

    it("pide los detalles de a pocos", async () => {
        let running = 0;
        let peak = 0;
        const { request } = portal([page(Array.from({ length: 12 }, (_, n) => card(n)))]);
        await fetchHiringRoom("acme", {
            ...request,
            get: async (url) => {
                peak = Math.max(peak, ++running);
                await new Promise((resolve) => setTimeout(resolve, 2));
                running--;
                return url.endsWith("/jobs") ? "" : vacancy;
            },
        });

        expect(peak).toBeGreaterThan(1);
        expect(peak).toBeLessThanOrEqual(4);
    });

    it("un detalle que falla o que no trae texto no tira la empresa y sigue publicado", async () => {
        const replies: Record<string, string | Error> = { [id(1)]: httpError(500), [id(2)]: emptyVacancy, [id(3)]: httpError(404) };
        const { request } = portal([page([card(1), card(2), card(3), card(4)])], (vacancyId) => replies[vacancyId] ?? vacancy);

        const listing = await fetchHiringRoom("acme", request);

        expect(listing.jobs.map((job) => job.externalId)).toEqual([`acme:${id(4)}`]);
        expect(listing.openIds).toHaveLength(4);
        // El que no tiene texto y el que ya no está se leyeron: falta uno solo
        expect(listing).toMatchObject({ warning: "no se pudo leer 1 aviso", outOfTime: false });
    });

    it("una lectura completa no avisa nada", async () => {
        const { request } = portal([page([card(1), card(2)])], (vacancyId) => (vacancyId === id(2) ? httpError(404) : vacancy));

        expect(await fetchHiringRoom("acme", request)).not.toHaveProperty("warning");
    });

    describe.each([403, 429])("si el sitio responde %i", (status) => {
        const cards = Array.from({ length: 20 }, (_, n) => card(n));

        it("en el portal o en la lista, no se pide nada más", async () => {
            const home = portal([page(cards)], () => vacancy, httpError(status));
            await expect(fetchHiringRoom("acme", home.request)).rejects.toMatchObject({ status });
            expect(home.sent).toHaveLength(1);

            // La primera página se leyó, pero de sus avisos no se llegó a pedir ninguno
            const list = portal([page(cards, 60), httpError(status), page([card(30)], 60)]);
            await expect(fetchHiringRoom("acme", list.request)).rejects.toMatchObject({ status });
            expect(list.sent).toHaveLength(3);
        });

        it("en un detalle, no salen más y se usa lo leído, con aviso", async () => {
            const { request, details } = portal([page(cards)], (vacancyId) => (vacancyId === id(5) ? httpError(status) : vacancy));

            const listing = await fetchHiringRoom("acme", request);

            // Los que ya habían salido junto con el rechazado terminan
            expect(details().length).toBeLessThanOrEqual(9);
            expect(listing.jobs).toHaveLength(details().length - 1);
            expect(listing.openIds).toHaveLength(20);
            expect(listing).toMatchObject({ warning: `el sitio respondió ${status} y no se pidió más`, outOfTime: false });
        });

        it("un 404 entre los rechazos no lo hace pasar por una empresa sin ofertas", async () => {
            const { request } = portal([page(cards)], (vacancyId) => httpError(vacancyId === id(0) ? 404 : status));

            await expect(fetchHiringRoom("acme", request)).rejects.toMatchObject({ status });
        });
    });

    it("si fallan todos los detalles es un error, no una empresa sin ofertas", async () => {
        const cards = [page([card(1), card(2)])];

        await expect(fetchHiringRoom("acme", portal(cards, () => httpError(429)).request)).rejects.toMatchObject({ status: 429 });
        await expect(fetchHiringRoom("acme", portal(cards, () => "<p>otro diseño</p>").request)).rejects.toThrow("Respuesta inesperada");
        // Con todos en 404 el sitio contestó: ya no están
        await expect(fetchHiringRoom("acme", portal(cards, () => httpError(404)).request)).resolves.toMatchObject({ jobs: [] });
    });

    it("si se corta la búsqueda, lo leído a medias no vale como respuesta", async () => {
        const controller = new AbortController();
        const { request } = portal([page([card(1), card(2)])], (vacancyId) => {
            if (vacancyId === id(2)) controller.abort(new Error("cortada"));
            return vacancy;
        });

        await expect(fetchHiringRoom("acme", { ...request, signal: controller.signal })).rejects.toThrow("cortada");
    });

    it("un nombre que no es un subdominio no llega a pedirse", async () => {
        for (const name of ["acme.evil.com", "acme_x", "-acme", "a/b", "acme@x", "www", "app", "candidates", "cuenta", "", "x".repeat(64)]) {
            const { request, sent } = portal([page([])]);
            await expect(fetchHiringRoom(name, request), name).rejects.toThrow();
            expect(sent).toEqual([]);
        }
    });
});

describe("tiempo", () => {
    afterEach(() => vi.useRealTimers());

    const START = Date.parse("2026-12-24T12:00:00Z");
    const elapsed = () => Date.now() - START;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const cards = Array.from({ length: 20 }, (_, n) => card(n));

    /** Un portal en el que cada pedido tarda `ms`; los avisos de `hangs` no contestan nunca, ni cuando se los corta. */
    function slowPortal(ms: number, hangs: (n: number) => boolean = () => false, pages: unknown[] = [page(cards)]) {
        vi.useFakeTimers({ now: START });
        const { request, sent } = portal(pages);
        const slow = {
            get: vi.fn(async (url: string, abort: AbortSignal) => {
                if (url.includes("/get_vacancy/") && hangs(parseInt(url.split("/").pop()!, 16))) return new Promise<string>(() => undefined);
                await wait(ms);
                return request.get(url, abort);
            }),
            post: vi.fn(async (url: string, form: Record<string, string>, abort: AbortSignal) => {
                await wait(ms);
                return request.post(url, form, abort);
            }),
        };
        return { request: slow, sent };
    }
    /** Corre hasta que termine y dice cuánto tardó. */
    async function run(request: HiringRoomRequest) {
        const settled = fetchHiringRoom("acme", request).then(
            (listing) => ({ listing, error: undefined, ms: elapsed() }),
            (error: unknown) => ({ listing: undefined, error, ms: elapsed() })
        );
        await vi.advanceTimersByTimeAsync(300_000);
        return settled;
    }

    it("cuando se acaba el tiempo no pide más y devuelve lo leído, con aviso", async () => {
        const { request } = slowPortal(1_000);

        const { listing, ms } = await run({ ...request, end: START + 4_500 });

        expect(ms).toBe(4_500);
        // El portal, la lista y dos tandas enteras; la tercera quedó por la mitad
        expect(listing!.jobs).toHaveLength(8);
        expect(request.get).toHaveBeenCalledTimes(1 + 12);
        expect(listing).toMatchObject({ warning: "no alcanzó el tiempo para leer todo", outOfTime: true });
        expect(listing!.openIds).toHaveLength(20);
    });

    it("lo que estaba en vuelo se corta", async () => {
        const { request } = slowPortal(1_000);

        await run({ ...request, end: START + 4_500 });

        expect(request.get.mock.calls.every(([, abort]) => abort.aborted)).toBe(true);
    });

    it("si se acaba mientras lee la lista, tampoco pide los detalles: es un error por falta de tiempo", async () => {
        const { request } = slowPortal(1_000, undefined, [page([card(1)], 2), page([card(2)], 2)]);

        const { error, ms } = await run({ ...request, end: START + 2_500 });

        expect(ms).toBe(2_500);
        expect(error).toMatchObject({ message: expect.stringMatching(/No alcanzó el tiempo/), outOfTime: true });
        expect(request.get).toHaveBeenCalledTimes(1);
    });

    it("sin tiempo no sale ningún pedido", async () => {
        const { request } = slowPortal(0);

        const { error } = await run({ ...request, end: START });

        expect(error).toMatchObject({ outOfTime: true });
        expect(request.get).not.toHaveBeenCalled();
    });

    it("una empresa que cuelga se suelta sola, aunque la búsqueda no tenga tope", async () => {
        const { request } = slowPortal(300, (n) => n >= 4);

        const { listing, ms } = await run(request);

        expect(ms).toBe(25_000);
        expect(listing!.jobs).toHaveLength(4);
        // La cortó su propio tope, no el de la búsqueda: con más tiempo daría lo mismo
        expect(listing).toMatchObject({ warning: "no alcanzó el tiempo para leer todo", outOfTime: false });
    });
});
