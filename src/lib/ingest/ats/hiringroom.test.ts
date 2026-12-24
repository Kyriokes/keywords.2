import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { requirementsSection } from "../stack";
import { fetchHiringRoom, hiringRoomAgeDays, parseHiringRoomPage, parseHiringRoomVacancy, type HiringRoomRequest } from "./hiringroom";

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
        ["Ayer", 1],
        ["Hace 1 día", 1],
        ["Hace 3 días", 3],
        ["Hace una semana", 7],
        ["Hace 2 semanas", 14],
        ["Hace un mes", 30],
        ["Hace 7 meses", 210],
        ["Hace 2 años", 730],
        ["30+ días", null],
        ["", null],
    ])("%j → %j", (text, days) => {
        expect(hiringRoomAgeDays(text)).toBe(days);
    });
});

describe("parseHiringRoomVacancy", () => {
    it("junta las secciones con su encabezado, en texto plano", () => {
        const text = parseHiringRoomVacancy(vacancy)!;

        expect(text).toMatch(/^Descripción del puesto\nBuscamos Ejecutivos de Cuentas/);
        expect(text).toContain("• Conocimiento en metodologías de venta consultiva");
        expect(text.indexOf("Requisitos")).toBeLessThan(text.indexOf("Beneficios"));
        expect(requirementsSection(text)).toMatch(/^Requisitos\n¿Qué esperamos de vos\?/);
        // Lo que está fuera de las secciones no es el aviso
        expect(text).not.toMatch(/Postularse|Universitario|[<>]|&[a-z]+;/);
    });

    it('"Postulación en base", sin texto, da vacío; una página que no es un aviso, null', () => {
        expect(parseHiringRoomVacancy(emptyVacancy)).toBe("");
        expect(parseHiringRoomVacancy("<html><body><p>Página no encontrada</p></body></html>")).toBeNull();
        expect(parseHiringRoomVacancy("<style>.job-description-content{margin:0}</style><div>Error</div>")).toBeNull();
    });

    it("un div adentro de la descripción no la corta", () => {
        const html = '<h6>Requisitos</h6><div class="job-description-content"><div>React</div><p>Node</p></div><div>Pie</div>';
        expect(parseHiringRoomVacancy(html)).toBe("Requisitos\nReact\nNode");
    });
});

describe("textos armados para trabar la lectura", () => {
    it.each(["<div", '<div class="', "job-description-content", '<div class="job-description-content">', "<h6", "<h6>", "</div>", "<a href="])(
        "%j repetido se lee en tiempo lineal",
        (piece) => {
            const html = piece.repeat(Math.ceil(3_000_000 / piece.length));
            const started = performance.now();
            parseHiringRoomVacancy(html);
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
            description: expect.stringContaining("metodologías de venta consultiva"),
            location: "Miraflores, Lima, Peru",
            seniorityHint: "SEMI_SENIOR",
            workModeHint: "ONSITE",
        });
    });

    it("la modalidad va en el lugar y presencial es solo una pista", async () => {
        const { request } = portal([page([card(1, { mode: "Remoto" }), card(2, { mode: "Híbrido" }), card(3, { mode: "Presencial" }), card(4, { mode: "Otra" })])]);

        const { jobs } = await fetchHiringRoom("acme", request);

        expect(jobs.map(({ location, workModeHint }) => [location, workModeHint])).toEqual([
            ["Remoto desde Miraflores, Lima, Peru", undefined],
            ["Híbrido · Miraflores, Lima, Peru", undefined],
            ["Miraflores, Lima, Peru", "ONSITE"],
            ["Miraflores, Lima, Peru", undefined],
        ]);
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

    it("otro error del paginador se propaga tal cual, en cualquier página", async () => {
        await expect(fetchHiringRoom("acme", portal([page([card(1)], 2), httpError(429)]).request)).rejects.toMatchObject({ status: 429 });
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
        for (const name of ["acme.evil.com", "acme_x", "-acme", "a/b", "acme@x", "www", "app", "", "x".repeat(64)]) {
            const { request, sent } = portal([page([])]);
            await expect(fetchHiringRoom(name, request), name).rejects.toThrow();
            expect(sent).toEqual([]);
        }
    });
});
