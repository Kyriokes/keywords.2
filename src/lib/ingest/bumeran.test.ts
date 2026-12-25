import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    BUMERAN_MAX_DETAILS,
    bumeranPostingUrl,
    bumeranQueries,
    createPacer,
    fetchBumeran,
    parseBumeranDetail,
    parseBumeranList,
    type BumeranRequest,
} from "./bumeran";
import { checkEligibility, type WorkMode } from "./eligibility";

// Fixtures recortadas de las de freehire (MIT, ver THIRD_PARTY_NOTICES.md)
const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", name), "utf8"));
const LIST = fixture("bumeran-list.json");
const DETAIL = fixture("bumeran-detail.json");
/** Dos días después del aviso más nuevo de la lista. */
const NOW = new Date("2026-10-29T12:00:00.000Z");
const ID = "1118498914";

const listCard = (fields: Record<string, unknown> = {}) => ({
    id: 1,
    titulo: "Desarrollador Full Stack",
    empresa: "Acme",
    confidencial: false,
    fechaHoraPublicacion: "28-10-2026 10:00:00",
    localizacion: "Capital Federal, Buenos Aires",
    modalidadTrabajo: "Presencial",
    ...fields,
});
const listOf = (...cards: Record<string, unknown>[]) => ({ total: cards.length, content: cards });
const detailOf = (fields: Record<string, unknown> = {}) => ({ aviso: { estado: "activo", descripcion: "<p>React</p>", ...fields } });
const httpError = (status: number) => Object.assign(new Error(`${status}`), { status });

/** El turno llega enseguida, pero después de que se atienda lo que ya respondió: como con un segundo en el medio. */
const nextTurn = () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true)));

function fakeRequest<T extends Partial<BumeranRequest>>(overrides = {} as T) {
    const post = vi.fn<BumeranRequest["post"]>(async () => listOf(listCard()));
    const get = vi.fn<BumeranRequest["get"]>(async () => detailOf());
    return { post, get, wantsTitle: () => true, pace: nextTurn, now: () => NOW, ...overrides };
}

describe("parseBumeranList", () => {
    const cards = parseBumeranList(LIST);

    it("lee cada aviso con su id, título, empresa, lugar, modalidad y fecha de Argentina", () => {
        expect(cards).toHaveLength(5);
        expect(cards[0]).toEqual({
            id: ID,
            title: "Analista Contable",
            company: "Calsa",
            location: "Capital Federal, Buenos Aires",
            workMode: "Híbrido",
            publishedAt: "2026-10-27T21:17:45.000Z",
        });
    });

    it("lee las tres modalidades; una desconocida no dice nada", () => {
        expect(cards[1].workMode).toBe("Presencial");
        expect(parseBumeranList(listOf(listCard({ modalidadTrabajo: "" })))[0].workMode).toBeNull();
        expect(parseBumeranList(listOf(listCard({ modalidadTrabajo: "Remoto" })))[0].workMode).toBe("Remoto");
    });

    it("una empresa oculta queda sin nombre", () => {
        const company = (empresa: string, confidencial = false) => parseBumeranList(listOf(listCard({ empresa, confidencial })))[0].company;

        expect(company("Grupo Gestión", true)).toBeNull();
        for (const hidden of ["Confidencial", "Consultora", "Importante Empresa de Retail", "Reconocida empresa del rubro", "Empresa Alimenticia", ""]) {
            expect(company(hidden), hidden).toBeNull();
        }
        for (const named of ["Empresa Distribuidora Sur S.A.", "Consultora Fashion RH", "ADECCO RECURSOS HUMANOS ARGENTINA"]) {
            expect(company(named), named).toBe(named);
        }
        expect(cards.filter((card) => card.company === null)).toHaveLength(2);
    });

    it("descarta los avisos sin id o sin título", () => {
        expect(parseBumeranList(listOf(listCard({ id: "../otro" }), listCard({ id: -1 }), listCard({ titulo: " " })))).toEqual([]);
    });

    it("sin 'content' es un error, no una lista vacía", () => {
        for (const data of [null, "<html>", {}, { total: 0 }, { content: "no" }]) expect(() => parseBumeranList(data)).toThrow(/Bumeran/);
        expect(parseBumeranList({ total: 0, content: [] })).toEqual([]);
    });
});

describe("parseBumeranDetail", () => {
    const salary = (salarioMinimo: unknown, salarioMaximo: unknown, nombre = "por Mes") =>
        parseBumeranDetail(detailOf({ requisitos: { salario: { salarioMinimo, salarioMaximo, frecuenciaPago: { nombre } } } }))?.salaryArs;

    it("trae la descripción sin HTML, conservando párrafos, y el sueldo en pesos", () => {
        const detail = parseBumeranDetail(DETAIL)!;

        expect(detail.closed).toBe(false);
        expect(detail.description.text).toContain("Requisitos\n\n• Experiencia previa en roles de ventas.");
        expect(detail.description.text).not.toContain("<");
        expect(detail.salaryArs).toEqual({ min: 1_200_000, max: 1_300_000 });
    });

    it("un sueldo con algún extremo menor a 100.000 no es un sueldo", () => {
        expect(salary(1, 2_500_000)).toBeUndefined();
        expect(salary(11_111, 111_111)).toBeUndefined();
        expect(salary(99_999, 99_999)).toBeUndefined();
        expect(salary(1_500_000, 1_000_000)).toBeUndefined();
        expect(salary(null, null)).toBeUndefined();
        expect(salary(1_000_000, 1_200_000, "por Hora")).toBeUndefined();
        expect(salary(100_000, 100_000)).toEqual({ min: 100_000, max: 100_000 });
    });

    it("un aviso vencido está cerrado", () => {
        expect(parseBumeranDetail(detailOf({ estado: "vencido" }))).toMatchObject({ closed: true });
        expect(parseBumeranDetail({ aviso: { estado: "vencido" } })).toMatchObject({ closed: true });
    });

    it("sin aviso o sin descripción no hay oferta", () => {
        for (const data of [null, {}, { aviso: null }, detailOf({ descripcion: "" })]) expect(parseBumeranDetail(data)).toBeNull();
    });
});

describe("links y términos", () => {
    it("el link público es el del sitio: título, empresa e id", () => {
        expect(bumeranPostingUrl(ID, "Analista Contable", "Calsa")).toBe(`https://www.bumeran.com.ar/empleos/analista-contable-calsa-${ID}.html`);
        expect(bumeranPostingUrl("7", "Diseñador/a", null)).toBe("https://www.bumeran.com.ar/empleos/disenador-a-7.html");
        expect(bumeranPostingUrl("7", "¿?", null)).toBe("https://www.bumeran.com.ar/empleos/7.html");
    });

    it("busca cada puesto como se publica acá, sin repetir y con tope", () => {
        expect(bumeranQueries(["Full Stack Developer", "Software Developer", "Data Analyst"])).toEqual([
            "Data Analyst", "full stack", "desarrollador", "programador",
        ]);
        expect(bumeranQueries(Array.from({ length: 30 }, (_, index) => `Puesto ${index}`))).toHaveLength(6);
    });
});

describe("fetchBumeran", () => {
    it("pide una página por término, con las cabeceras del sitio", async () => {
        const request = fakeRequest();

        await fetchBumeran(["Full Stack Developer"], request);

        expect(request.post).toHaveBeenCalledTimes(1);
        const [url, body, headers] = request.post.mock.calls[0];
        expect(url).toBe("https://www.bumeran.com.ar/api/avisos/searchV2?pageSize=100&page=0&sort=RECIENTES");
        expect(body).toEqual({ json: { filtros: [], query: "full stack", internacional: false } });
        expect(headers).toEqual({ "x-site-id": "BMAR", Referer: "https://www.bumeran.com.ar/empleos.html" });
        expect(request.get.mock.calls[0].slice(0, 2)).toEqual(["https://www.bumeran.com.ar/api/candidates/fichaAvisoNormalizada/1", headers]);
    });

    it("arma la oferta con la modalidad, el sueldo en el texto y sin formulario aparte", async () => {
        const request = fakeRequest({
            post: vi.fn(async () => listOf(listCard({ modalidadTrabajo: "Híbrido" }))),
            get: vi.fn(async () => DETAIL),
        });

        const [job] = await fetchBumeran(["Full Stack Developer"], request);

        expect(job).toMatchObject({
            source: "bumeran",
            externalId: "1",
            company: "Acme",
            applyUrl: null,
            url: "https://www.bumeran.com.ar/empleos/desarrollador-full-stack-acme-1.html",
            location: "Híbrido · Capital Federal, Buenos Aires, Argentina",
            publishedAt: "2026-10-28T13:00:00.000Z",
        });
        expect(job.description.text).toContain("Sueldo publicado: $ 1.200.000 a $ 1.300.000 por mes");
        expect(job.salaryUsdMonthly).toBeUndefined();
    });

    it("filtra por título antes de pedir detalles: la lista puede no venir filtrada", async () => {
        const request = fakeRequest({
            post: vi.fn(async () => listOf(listCard(), listCard({ id: 2, titulo: "Analista Contable" }))),
            wantsTitle: async (title: string) => title.includes("Full Stack"),
        });

        const jobs = await fetchBumeran(["Full Stack Developer"], request);

        expect(jobs.map((job) => job.externalId)).toEqual(["1"]);
        expect(request.get).toHaveBeenCalledTimes(1);
    });

    it("pide como mucho 40 detalles, de los más nuevos, y ninguno de avisos viejos, sin fecha o repetidos", async () => {
        const many = Array.from({ length: 60 }, (_, index) =>
            listCard({ id: index + 1, fechaHoraPublicacion: `28-10-2026 10:${String(index).padStart(2, "0")}:00` })
        );
        const request = fakeRequest({
            post: vi.fn(async () => listOf(...many, listCard({ id: 100, fechaHoraPublicacion: "01-10-2026 10:00:00" }), listCard({ id: 101, fechaHoraPublicacion: "" }))),
        });

        const jobs = await fetchBumeran(["Full Stack Developer", "Backend Developer"], request);

        expect(jobs).toHaveLength(BUMERAN_MAX_DETAILS);
        expect(request.get).toHaveBeenCalledTimes(40);
        expect(jobs[0].externalId).toBe("60");
        expect(jobs.at(-1)!.externalId).toBe("21");
    });

    it("un aviso vencido o que da 404 no entra, y la fuente no falla", async () => {
        const request = fakeRequest({
            post: vi.fn(async () => listOf(listCard(), listCard({ id: 2 }), listCard({ id: 3 }))),
            get: vi.fn(async (url: string) => {
                if (url.endsWith("/1")) return detailOf({ estado: "vencido" });
                if (url.endsWith("/2")) throw httpError(404);
                return detailOf();
            }),
        });

        expect((await fetchBumeran(["Full Stack Developer"], request)).map((job) => job.externalId)).toEqual(["3"]);
    });

    it("si todos los avisos pedidos están cerrados, la lista queda vacía sin error", async () => {
        const request = fakeRequest({ get: vi.fn(async () => { throw httpError(404); }) });

        await expect(fetchBumeran(["Full Stack Developer"], request)).resolves.toEqual([]);
    });

    it("un término que falla no frena a los demás; si fallan todos, la fuente falla", async () => {
        const post = vi.fn<BumeranRequest["post"]>(async () => listOf(listCard())).mockRejectedValueOnce(httpError(500));

        await expect(fetchBumeran(["Full Stack Developer", "Backend Developer"], fakeRequest({ post }))).resolves.toHaveLength(1);
        await expect(fetchBumeran(["Full Stack Developer"], fakeRequest({ post: vi.fn(async () => ({ mensaje: "no" })) }))).rejects.toThrow(/Bumeran/);
    });

    it.each([403, 429])("con un %i no insiste: la fuente queda anotada como caída", async (status) => {
        const post = vi.fn<BumeranRequest["post"]>(async () => {
            throw httpError(status);
        });
        const request = fakeRequest({ post });

        await expect(fetchBumeran(["Full Stack Developer", "Backend Developer", "Web Developer"], request)).rejects.toMatchObject({ status });
        expect(post).toHaveBeenCalledTimes(1);
        expect(request.get).not.toHaveBeenCalled();
    });

    it("un 403 en un detalle corta los que faltan y es un error de la fuente", async () => {
        const get = vi.fn<BumeranRequest["get"]>(async () => {
            throw httpError(403);
        });
        const request = fakeRequest({ post: vi.fn(async () => listOf(listCard(), listCard({ id: 2 }), listCard({ id: 3 }))), get });

        await expect(fetchBumeran(["Full Stack Developer"], request)).rejects.toMatchObject({ status: 403 });
        expect(get).toHaveBeenCalledTimes(1);
    });

    it.each([403, 429])("un %i a mitad de los detalles deja lo que ya se leyó y avisa", async (status) => {
        const warn = vi.fn();
        const post = vi.fn(async () => listOf(...[6, 4, 2, 1].map((id) => listCard({ id, fechaHoraPublicacion: `28-10-2026 1${id}:00:00` }))));
        const request = fakeRequest({ post, get: vi.fn<BumeranRequest["get"]>(async (url) => {
            if (url.endsWith("/2")) throw httpError(status);
            return detailOf();
        }), warn });

        const jobs = await fetchBumeran(["Full Stack Developer"], request);

        expect(jobs.map((job) => job.externalId)).toEqual(["6", "4"]);
        expect(request.get).toHaveBeenCalledTimes(3);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(String(status)), false);
    });

    it("los puestos que no entran en las 6 búsquedas quedan anotados, siempre los mismos", async () => {
        const terms = ["h", "g", "f", "e", "d", "c", "b", "a"];
        const warn = vi.fn();
        const request = fakeRequest({ warn });

        await fetchBumeran(terms, request);

        expect(request.post.mock.calls.map(([, body]) => (body.json as { query: string }).query)).toEqual(["a", "b", "c", "d", "e", "f"]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("g, h"), false);
    });

    it("el país es el que dice el detalle, y un remoto del interior no se descarta", async () => {
        const at = async (detalle: string, paisDetalle: string) => {
            const [job] = await fetchBumeran(
                ["Full Stack Developer"],
                fakeRequest({
                    post: vi.fn(async () => listOf(listCard({ titulo: "Desarrollador Full Stack (Remoto)", localizacion: "Rosario, Santa Fe" }))),
                    get: vi.fn(async () => detailOf({ localizacion: { detalle, paisDetalle } })),
                })
            );
            const { blockers } = checkEligibility(
                { ...job, description: job.description.text, seniority: null },
                { workModes: ["REMOTE"], seniorityPolicy: "FLEXIBLE", minScore: 40, minRelocationSalaryUsd: null }
            );
            return { location: job.location, blockers };
        };

        expect(await at("Rosario, Santa Fe, Argentina", "Argentina")).toEqual({ location: "Rosario, Santa Fe, Argentina", blockers: [] });
        expect(await at("Rosario, Santa Fe", "Argentina")).toEqual({ location: "Rosario, Santa Fe, Argentina", blockers: [] });
        expect(await at("Montevideo", "Uruguay")).toEqual({ location: "Montevideo, Uruguay", blockers: ["Solo para Montevideo, Uruguay"] });
        // Sin país en el detalle no se inventa uno
        expect((await at("", "")).location).toBe("Rosario, Santa Fe");
    });

    it("la empresa que el detalle marca como confidencial no se nombra, ni en el link", async () => {
        const [job] = await fetchBumeran(
            ["Full Stack Developer"],
            fakeRequest({ get: vi.fn(async () => detailOf({ empresa: { denominacion: "Acme", confidencial: true } })) })
        );

        expect(job.company).toBeNull();
        expect(job.url).toBe("https://www.bumeran.com.ar/empleos/desarrollador-full-stack-1.html");
    });

    it("si ningún detalle se pudo leer, es un error y no una lista vacía", async () => {
        await expect(fetchBumeran(["Full Stack Developer"], fakeRequest({ get: vi.fn(async () => ({ otra: "forma" })) }))).rejects.toThrow(/Bumeran/);
    });

    it("una búsqueda cortada no pide nada más", async () => {
        const controller = new AbortController();
        controller.abort(new Error("cortada"));
        const request = fakeRequest({ signal: controller.signal });

        await expect(fetchBumeran(["Full Stack Developer"], request)).rejects.toThrow("cortada");
        expect(request.post).not.toHaveBeenCalled();
    });
});

describe("el mismo aviso publicado en Bumeran y en ZonaJobs", () => {
    const BM = 1118709552;
    const ZJ = 2195801;
    const bm = (fields: Record<string, unknown> = {}) => listCard({ id: BM, fechaHoraPublicacion: "28-10-2026 15:15:53", ...fields });
    const zj = (fields: Record<string, unknown> = {}) => listCard({ id: ZJ, fechaHoraPublicacion: "28-10-2026 15:15:56", ...fields });
    const idsOf = async (cards: Record<string, unknown>[], extra: Partial<BumeranRequest> = {}) => {
        const request = fakeRequest({ post: vi.fn(async () => listOf(...cards)), ...extra });
        const jobs = await fetchBumeran(["Full Stack Developer"], request);
        expect(request.get).toHaveBeenCalledTimes(jobs.length);
        return jobs.map((job) => job.externalId).sort();
    };

    it("entra una sola vez, con el id de 10 dígitos, en cualquier orden", async () => {
        expect(await idsOf([zj(), bm()])).toEqual([String(BM)]);
        expect(await idsOf([bm(), zj()])).toEqual([String(BM)]);
    });

    it("también si la empresa está oculta en los dos, y sin mirar mayúsculas ni acentos del título", async () => {
        const hidden = { confidencial: true };
        expect(await idsOf([bm(hidden), zj({ ...hidden, titulo: "  DESARROLLADOR   Full Stáck " })])).toEqual([String(BM)]);
    });

    it.each([
        ["otro título", { titulo: "Desarrollador Backend" }],
        ["otra empresa", { empresa: "Otra" }],
        ["empresa oculta en uno solo", { confidencial: true }],
        ["otro lugar", { localizacion: "Rosario, Santa Fe" }],
        ["más de un minuto de diferencia", { fechaHoraPublicacion: "28-10-2026 15:16:54" }],
    ])("con %s son dos avisos", async (_case, fields) => {
        expect(await idsOf([bm(), zj(fields)])).toEqual([String(BM), String(ZJ)].sort());
    });

    it("dos vacantes del mismo sitio siguen siendo dos", async () => {
        expect(await idsOf([bm(), bm({ id: BM + 1 })])).toEqual([String(BM), String(BM + 1)]);
        expect(await idsOf([zj(), zj({ id: ZJ + 1 })])).toEqual([String(ZJ), String(ZJ + 1)]);
    });

    it("dos vacantes iguales publicadas en los dos sitios quedan en dos", async () => {
        expect(await idsOf([bm(), bm({ id: BM + 1 }), zj(), zj({ id: ZJ + 1 })])).toEqual([String(BM), String(BM + 1)]);
    });

    it("las gemelas no gastan los 40 detalles", async () => {
        const pairs = Array.from({ length: 40 }, (_, index) => {
            const fechaHoraPublicacion = `28-10-2026 10:${String(index).padStart(2, "0")}:00`;
            const titulo = `Desarrollador Full Stack ${index}`;
            return [bm({ id: BM + index, titulo, fechaHoraPublicacion }), zj({ id: ZJ + index, titulo, fechaHoraPublicacion })];
        }).flat();

        expect(await idsOf(pairs)).toHaveLength(40);
    });
});

describe("la modalidad 'Presencial', que es la del formulario por defecto", () => {
    const check = async (workModes: WorkMode[], description: string, fields: Record<string, unknown> = {}) => {
        const [job] = await fetchBumeran(
            ["Full Stack Developer"],
            fakeRequest({
                post: vi.fn(async () => listOf(listCard(fields))),
                get: vi.fn(async () => detailOf({ descripcion: description })),
            })
        );
        return checkEligibility(
            { ...job, description: job.description.text, seniority: null },
            { workModes, seniorityPolicy: "FLEXIBLE", minScore: 40, minRelocationSalaryUsd: null }
        );
    };

    it("sin otra pista y aceptando solo remoto, se descarta diciendo de dónde sale", async () => {
        const result = await check(["REMOTE"], "<p>React</p>");

        expect(result.blockers).toEqual(["Presencial según la publicación"]);
        expect(result.warnings).not.toContain("modalidad sin indicar");
    });

    it.each([
        ["100% remoto", "<p>Trabajo 100% remoto. React</p>"],
        ["home office", "<p>React. Modalidad home office.</p>"],
        ["remoto al final de un aviso largo", `<p>${"React y más. ".repeat(500)}Es 100% remoto.</p>`],
    ])("si el texto dice %s, gana el texto", async (_case, description) => {
        const result = await check(["REMOTE"], description);

        expect(result).toMatchObject({ workMode: "REMOTE", blockers: [] });
    });

    it("si el título dice (Remoto), gana el título", async () => {
        const result = await check(["REMOTE"], "<p>React</p>", { titulo: "Desarrollador Full Stack (Remoto)" });

        expect(result).toMatchObject({ workMode: "REMOTE", blockers: [] });
    });

    it("aceptando presencial y en Buenos Aires, pasa y la nota dice de dónde sale", async () => {
        const result = await check(["REMOTE", "ONSITE"], "<p>React</p>");

        expect(result).toMatchObject({ workMode: "ONSITE", blockers: [] });
        expect(result.summary).toContain("Presencial según la publicación");
    });

    it("aceptando presencial pero fuera de Buenos Aires, se descarta diciendo de dónde sale", async () => {
        const result = await check(["ONSITE"], "<p>React</p>", { localizacion: "Rosario, Santa Fe, Argentina" });

        expect(result.blockers).toEqual(["Presencial según la publicación, fuera de Buenos Aires"]);
    });

    it("si el texto dice presencial, el motivo es el de siempre", async () => {
        const result = await check(["REMOTE"], "<p>React. Trabajo presencial.</p>");

        expect(result.blockers).toEqual(["Presencial"]);
    });
});

describe("ritmo y tiempo", () => {
    afterEach(() => vi.useRealTimers());

    const many = () => listOf(...Array.from({ length: 60 }, (_, index) => listCard({ id: index + 1 })));
    const startTimes = () => {
        vi.useFakeTimers({ now: NOW });
        const sent: number[] = [];
        const request = fakeRequest({
            post: vi.fn(async () => (sent.push(Date.now() - NOW.getTime()), many())),
            get: vi.fn(async () => (sent.push(Date.now() - NOW.getTime()), detailOf())),
            pace: createPacer(1000),
            now: () => new Date(),
        });
        return { sent, request };
    };

    it("si el tiempo no alcanza, lo dice junto con lo que leyó", async () => {
        const { request } = startTimes();
        const warn = vi.fn();

        const pending = fetchBumeran(["Full Stack Developer"], { ...request, warn, deadline: NOW.getTime() + 30_000 });
        await vi.advanceTimersByTimeAsync(60_000);

        expect((await pending).length).toBeGreaterThan(0);
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/tiempo/), true);
    });

    it("una lectura completa no avisa nada", async () => {
        const warn = vi.fn();

        await fetchBumeran(["Full Stack Developer"], fakeRequest({ warn }));

        expect(warn).not.toHaveBeenCalled();
    });

    it("si todos los detalles pedidos fallan de verdad y además se acaba el tiempo, informa el error real", async () => {
        const request = fakeRequest({
            post: vi.fn(async () => listOf(listCard(), listCard({ id: 2 }))),
            get: vi.fn(async () => { throw httpError(500); }),
            // Turno para la lista y para un solo detalle
            pace: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false),
        });

        const error = await fetchBumeran(["Full Stack Developer"], request).catch((caught: unknown) => caught);

        expect(error).toMatchObject({ status: 500 });
        expect(error).not.toHaveProperty("outOfTime");
    });

    it("con candidatos y sin turno para ningún detalle, es un error y no 'no hay ofertas'", async () => {
        const request = fakeRequest({ pace: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false) });

        await expect(fetchBumeran(["Full Stack Developer"], request)).rejects.toMatchObject({
            message: expect.stringMatching(/No alcanzó el tiempo/),
            outOfTime: true,
        });
        expect(request.get).not.toHaveBeenCalled();
    });

    it("varias búsquedas a la vez con poco tiempo guardan turnos para los detalles", async () => {
        const { request } = startTimes();
        const search = (name: string) =>
            fetchBumeran([1, 2, 3, 4].map((n) => `${name} ${n}`), { ...request, deadline: NOW.getTime() + 30_000 }).then(
                (jobs) => jobs.length,
                () => 0
            );

        const pending = Promise.all(["a", "b", "c", "d"].map(search));
        await vi.advanceTimersByTimeAsync(60_000);
        const counts = await pending;

        expect(counts.every((count) => count > 0), String(counts)).toBe(true);
    });

    it("sale un pedido por segundo y con 6 términos entran los 40 detalles", async () => {
        const { sent, request } = startTimes();

        const pending = fetchBumeran(Array.from({ length: 6 }, (_, index) => `Puesto ${index}`), request);
        await vi.advanceTimersByTimeAsync(60_000);

        await expect(pending).resolves.toHaveLength(40);
        expect(sent).toEqual(Array.from({ length: 46 }, (_, index) => index * 1000));
    });

    it("si el tiempo de la búsqueda no alcanza, deja de pedir y devuelve lo que ya tiene", async () => {
        const { sent, request } = startTimes();

        // A la búsqueda le quedan 30 s: la fuente deja margen para lo que sigue
        const pending = fetchBumeran(["Full Stack Developer"], { ...request, deadline: NOW.getTime() + 30_000 });
        await vi.advanceTimersByTimeAsync(60_000);
        const jobs = await pending;

        expect(sent.at(-1)).toBeLessThanOrEqual(10_000);
        expect(jobs).toHaveLength(sent.length - 1);
        expect(jobs.length).toBeGreaterThan(0);
    });

    it("si no hay tiempo ni para la lista, es un error y no una lista vacía", async () => {
        const request = fakeRequest({ deadline: NOW.getTime() });

        await expect(fetchBumeran(["Full Stack Developer"], { ...request, pace: createPacer(1000) })).rejects.toThrow(/tiempo/);
        expect(request.post).not.toHaveBeenCalled();
    });
});
