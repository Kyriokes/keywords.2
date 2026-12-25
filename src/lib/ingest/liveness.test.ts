import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// Por defecto el directorio no tiene otra escritura: las pruebas no dependen del real
const otherSpelling = vi.hoisted(() => vi.fn());
vi.mock("./employers", () => ({ otherSpelling }));

// Respuestas reales del 2026-12-25, recortadas (la de una oferta abierta de Workable no se pudo ver)
import real from "./fixtures/liveness.json";
import { checkPosting as checkPostings, inspectPosting, postingRefFromUrl, postingRefsOf, type PostingRef } from "./liveness";

const checkPosting = (ref: PostingRef, signal?: AbortSignal) => checkPostings([ref], signal);

const LEVER_ID = "09e6f66a-5061-456d-a067-9161ed365d60";
const ASHBY_ID = "d3bc1ced-3ce4-4086-a050-555055dbb1ff";

type Answer = { status?: number; body?: unknown; location?: string } | Error | "HANGS";
/** Qué contesta cada dirección; pedir una que no está hace fallar la prueba. */
let answers: Record<string, Answer>;
const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url));

beforeEach(() => {
    vi.clearAllMocks();
    answers = {};
    otherSpelling.mockResolvedValue(null);
    vi.stubGlobal(
        "fetch",
        vi.fn((url: string, { signal }: { signal?: AbortSignal } = {}) => {
            const answer = answers[url];
            if (answer === undefined) throw new Error(`Pedido inesperado: ${url}`);
            if (answer === "HANGS") return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
            if (answer instanceof Error) return Promise.reject(answer);
            const { status = 200, body = "", location } = answer;
            const text = typeof body === "string" ? body : JSON.stringify(body);
            return Promise.resolve(new Response(text, { status, headers: location ? { location } : {} }));
        })
    );
});
afterEach(() => vi.unstubAllGlobals());

describe("postingRefFromUrl", () => {
    it.each<[string, PostingRef]>([
        ["https://boards.greenhouse.io/Stripe/jobs/123?gh_jid=123", { source: "greenhouse", board: "Stripe", id: "123" }],
        ["https://job-boards.greenhouse.io/gitlab/jobs/8985068002/", { source: "greenhouse", board: "gitlab", id: "8985068002" }],
        ["https://job-boards.greenhouse.io/gitlab/jobs/8985068002/apply", { source: "greenhouse", board: "gitlab", id: "8985068002" }],
        ["https://job-boards.eu.greenhouse.io/acme/jobs/9", { source: "greenhouse", board: "acme", id: "9" }],
        ["https://boards.eu.greenhouse.io/acme/jobs/9", { source: "greenhouse", board: "acme", id: "9" }],
        ["https://boards.greenhouse.io/embed/job_app?for=acme&token=77", { source: "greenhouse", board: "acme", id: "77" }],
        [`https://jobs.lever.co/StudioThree/${LEVER_ID}`, { source: "lever", board: "StudioThree", id: LEVER_ID }],
        [`https://jobs.lever.co/StudioThree/${LEVER_ID}/apply?lever-source=x`, { source: "lever", board: "StudioThree", id: LEVER_ID }],
        [`https://jobs.eu.lever.co/Expana/${LEVER_ID}/apply`, { source: "lever", board: "Expana@eu", id: LEVER_ID }],
        [`https://jobs.ashbyhq.com/linear/${ASHBY_ID}`, { source: "ashby", board: "linear", id: ASHBY_ID }],
        [`https://jobs.ashbyhq.com/linear/${ASHBY_ID}/application`, { source: "ashby", board: "linear", id: ASHBY_ID }],
        [`https://jobs.ashbyhq.com/Acme%20Labs/${ASHBY_ID}`, { source: "ashby", board: "Acme Labs", id: ASHBY_ID }],
        ["https://apply.workable.com/workstate/j/B289E00FD2/", { source: "workable", board: "workstate", id: "B289E00FD2" }],
        ["https://apply.workable.com/workstate/j/B289E00FD2/apply/", { source: "workable", board: "workstate", id: "B289E00FD2" }],
        ["https://apply.workable.com/workstate/jobs/view/B289E00FD2", { source: "workable", board: "workstate", id: "B289E00FD2" }],
        ["https://jobs.smartrecruiters.com/Endava/744000154726210", { source: "smartrecruiters", board: "Endava", id: "744000154726210" }],
        ["https://jobs.smartrecruiters.com/BoschGroup/744000168963609--xin1-ps-rbcw?oga=true", { source: "smartrecruiters", board: "BoschGroup", id: "744000168963609" }],
        [
            "https://jobs.smartrecruiters.com/BoschGroup/74b8b9fe-5b3e-4e12-b6b5-49e6963ba5a7-dev",
            { source: "smartrecruiters", board: "BoschGroup", id: "74b8b9fe-5b3e-4e12-b6b5-49e6963ba5a7" },
        ],
    ])("%s", (url, ref) => {
        expect(postingRefFromUrl(url)).toEqual(ref);
    });

    it.each([
        // Con ".." el link que se lee no es el que se abre
        `https://jobs.lever.co/acme/../otra/${LEVER_ID}`,
        `https://jobs.lever.co/acme/%2e%2E/otra/${LEVER_ID}`,
        `https://jobs.lever.co/../${LEVER_ID}`,
        `https://jobs.lever.co/acme%2Fotra/${LEVER_ID}`,
        `https://jobs.lever.co/acme/${LEVER_ID}%2F..`,
        "https://boards.greenhouse.io/embed/job_app?for=..%2Facme&token=77",
        // Dominios parecidos
        `https://jobs.lever.co.evil.com/acme/${LEVER_ID}`,
        `https://jobs.lever.co@evil.com/acme/${LEVER_ID}`,
        `https://evil.com/jobs.lever.co/acme/${LEVER_ID}`,
        "https://evilgreenhouse.io/acme/jobs/1",
        // No dicen de qué empresa son, o no son una publicación
        "https://apply.workable.com/j/B289E00FD2",
        "https://apply.workable.com/api/j/B289E00FD2",
        "https://apply.workable.com/acme/j/apply",
        "https://boards.greenhouse.io/embed/job_app?token=77",
        "https://boards.greenhouse.io/embed/job_board?for=acme&token=77",
        "https://boards.greenhouse.io/acme",
        "https://jobs.lever.co/acme",
        "https://jobs.lever.co/acme/apply",
        "https://jobs.lever.co/acme@eu/09e6f66a-5061-456d-a067-9161ed365d60",
        "https://jobs.smartrecruiters.com/oneclick-ui/company/Bosch/publication/74b8b9fe-5b3e-4e12-b6b5-49e6963ba5a7",
        // Otros sitios
        "https://fravega.hiringroom.com/jobs/get_vacancy/66708149410915a44e5d9e93",
        "https://www.linkedin.com/jobs/view/1/",
        "no es un link",
        "",
    ])("null: %s", (url) => {
        expect(postingRefFromUrl(url)).toBeNull();
    });

    it("un link más largo que lo que se guarda no se lee", () => {
        expect(postingRefFromUrl(`https://boards.greenhouse.io/acme/jobs/1?x=${"a".repeat(5_000)}`)).toBeNull();
    });

    describe("los avisos de una oferta", () => {
        const lever = `https://jobs.lever.co/acme/${LEVER_ID}`;
        const greenhouse = "https://boards.greenhouse.io/acme/jobs/1";
        const sources = (offer: { applyUrl: string | null; link: string | null }) => postingRefsOf(offer).map(({ source }) => source);

        it("la publicación vale sola únicamente si no hay formulario", () => {
            expect(sources({ applyUrl: null, link: greenhouse })).toEqual(["greenhouse"]);
            expect(sources({ applyUrl: null, link: null })).toEqual([]);
            // El formulario está en un sitio al que no se le puede preguntar: puede seguir abierto
            expect(sources({ applyUrl: "https://acme.com/form", link: greenhouse })).toEqual([]);
            expect(sources({ applyUrl: "", link: greenhouse })).toEqual([]);
        });

        it("si los dos links dicen avisos distintos, cuentan los dos", () => {
            expect(sources({ applyUrl: lever, link: greenhouse })).toEqual(["lever", "greenhouse"]);
            expect(sources({ applyUrl: `${lever}/apply`, link: lever })).toEqual(["lever"]);
            expect(sources({ applyUrl: lever, link: "https://remotive.com/1" })).toEqual(["lever"]);
            // Otra escritura puede ser otra empresa: ante la duda, tienen que faltar las dos
            expect(sources({ applyUrl: lever, link: lever.replace("acme", "Acme") })).toEqual(["lever", "lever"]);
        });
    });
});

const GREENHOUSE: PostingRef = { source: "greenhouse", board: "gitlab", id: "8985068002" };
const GREENHOUSE_API = "https://boards-api.greenhouse.io/v1/boards/gitlab/jobs/8985068002";
const LEVER: PostingRef = { source: "lever", board: "StudioThree", id: LEVER_ID };
const LEVER_API = `https://api.lever.co/v0/postings/StudioThree/${LEVER_ID}`;
const LEVER_PAGE = `https://jobs.lever.co/StudioThree/${LEVER_ID}`;
const WORKABLE: PostingRef = { source: "workable", board: "acme", id: "B289E00FD2" };
const WORKABLE_API = "https://apply.workable.com/api/v2/accounts/acme/jobs/B289E00FD2";
const SMART: PostingRef = { source: "smartrecruiters", board: "BoschGroup", id: "744000168963609" };
const SMART_API = "https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/744000168963609";
const ASHBY: PostingRef = { source: "ashby", board: "linear", id: ASHBY_ID };
const ASHBY_API = "https://api.ashbyhq.com/posting-api/job-board/linear";

const PORTALS: [string, PostingRef, string][] = [
    ["greenhouse", GREENHOUSE, GREENHOUSE_API],
    ["lever", LEVER, LEVER_API],
    ["workable", WORKABLE, WORKABLE_API],
    ["smartrecruiters", SMART, SMART_API],
    ["ashby", ASHBY, ASHBY_API],
];

describe("checkPosting", () => {
    it.each<[string, PostingRef, string, unknown]>([
        ["greenhouse", GREENHOUSE, GREENHOUSE_API, real.greenhouseOpen],
        ["lever", LEVER, LEVER_API, real.leverOpen],
        ["workable", WORKABLE, WORKABLE_API, { shortcode: "B289E00FD2", state: "published" }],
        ["smartrecruiters", SMART, SMART_API, real.smartRecruitersOpen],
        ["ashby", ASHBY, ASHBY_API, real.ashbyBoard],
    ])("%s: publicada", async (_name, ref, url, body) => {
        answers[url] = { body };
        await expect(checkPosting(ref)).resolves.toBe("OPEN");
        expect(asked()).toEqual([url]);
    });

    it.each(PORTALS)("%s: ante la duda no dice que está cerrada", async (_name, ref, url) => {
        const doubts: Answer[] = [
            ...[400, 401, 403, 408, 429, 500, 502, 503].map((status) => ({ status })),
            { body: "<html>esperá</html>" },
            { body: "" },
            { body: "{}" },
            { body: "null" },
            { body: "[]" },
            { status: 302, location: "https://otro-sitio.com/" },
            new TypeError("fetch failed"),
        ];
        for (const answer of doubts) {
            answers[url] = answer;
            await expect(checkPosting(ref), JSON.stringify(answer)).resolves.toBe("UNKNOWN");
        }
    });

    it.each(PORTALS)("%s: si se acaba el tiempo no espera la respuesta", async (_name, ref, url) => {
        answers[url] = "HANGS";
        await expect(checkPosting(ref, AbortSignal.timeout(20))).resolves.toBe("UNKNOWN");
        await expect(checkPosting(ref, AbortSignal.abort())).resolves.toBe("UNKNOWN");
    });

    it.each([404, 410])("Greenhouse y Workable: un %s que dice que no está es cerrada", async (status) => {
        answers[GREENHOUSE_API] = { ...real.greenhouseGone, status };
        answers[WORKABLE_API] = { ...real.workableGone, status };
        await expect(checkPosting(GREENHOUSE)).resolves.toBe("CLOSED");
        await expect(checkPosting(WORKABLE)).resolves.toBe("CLOSED");
    });

    describe("un 404 cualquiera no es prueba", () => {
        const PROOFS: [string, PostingRef, string, { status: number; body: string }][] = [
            ["greenhouse", GREENHOUSE, GREENHOUSE_API, real.greenhouseGone],
            ["lever", LEVER, LEVER_API, real.leverGone],
            ["workable", WORKABLE, WORKABLE_API, real.workableGone],
        ];
        beforeEach(() => {
            answers[LEVER_PAGE] = { status: 404 };
        });

        it.each(PROOFS)("%s: solo vale con el texto del portal", async (_name, ref, url, gone) => {
            answers[url] = gone;
            await expect(checkPosting(ref)).resolves.toBe("CLOSED");
            const others = ["", "Not Found", "<html>404</html>", "{}", "null", '{"error":"Route not found"}', `${gone.body} ${"x".repeat(5_000)}`, `<p>${gone.body}</p>`];
            for (const status of [404, 410]) {
                for (const body of others) {
                    answers[url] = { status, body };
                    await expect(checkPosting(ref), `${status} ${body.slice(0, 40)}`).resolves.toBe("UNKNOWN");
                }
            }
        });

        it.each(PROOFS)("%s: no vale si vino de una redirección", async (_name, ref, url, gone) => {
            answers[url] = { status: 301, location: "/mudado" };
            answers[new URL("/mudado", url).href] = gone;
            await expect(checkPosting(ref)).resolves.toBe("UNKNOWN");
        });
    });

    it("una respuesta que habla de otra publicación no dice nada", async () => {
        answers[GREENHOUSE_API] = { body: { ...real.greenhouseOpen, id: 1 } };
        answers[LEVER_API] = { body: { ...real.leverOpen, id: "otro" } };
        answers[SMART_API] = { body: { ...real.smartRecruitersOpen, id: "1", uuid: "otro", active: false } };
        for (const ref of [GREENHOUSE, LEVER, SMART]) await expect(checkPosting(ref)).resolves.toBe("UNKNOWN");
    });

    describe("Lever: el 404 de la API se confirma en la página", () => {
        beforeEach(() => {
            answers[LEVER_API] = real.leverGone;
        });

        it("cerrada si la página también da 404", async () => {
            answers[LEVER_PAGE] = { status: 404 };
            await expect(checkPosting(LEVER)).resolves.toBe("CLOSED");
            expect(asked()).toEqual([LEVER_API, LEVER_PAGE]);
        });

        it("un aviso confidencial (la página sigue abierta) no está cerrado", async () => {
            answers[LEVER_PAGE] = { body: "<h1>Dev</h1>" };
            await expect(checkPosting(LEVER)).resolves.toBe("UNKNOWN");
        });

        it("si la página no se puede leer o manda a otro dominio, no se sabe", async () => {
            answers["https://jobs.lever.co/inicio"] = { status: 404 };
            for (const answer of [{ status: 403 }, { status: 410 }, { status: 429 }, { status: 503 }, { status: 302, location: "/inicio" }, { status: 302, location: "https://acme.com/404" }, new TypeError("x")]) {
                answers[LEVER_PAGE] = answer;
                await expect(checkPosting(LEVER)).resolves.toBe("UNKNOWN");
            }
            expect(asked().some((url) => url.includes("acme.com"))).toBe(false);
        });

        it("la de Europa se pide en sus dos dominios", async () => {
            const api = `https://api.eu.lever.co/v0/postings/Expana/${LEVER_ID}`;
            const page = `https://jobs.eu.lever.co/Expana/${LEVER_ID}`;
            answers[api] = real.leverGone;
            answers[page] = { status: 404 };
            await expect(checkPosting({ ...LEVER, board: "Expana@eu" })).resolves.toBe("CLOSED");
            expect(asked()).toEqual([api, page]);
        });
    });

    describe("la escritura de la empresa", () => {
        const typed: PostingRef = { ...LEVER, board: "studiothree" };
        const typedApi = `https://api.lever.co/v0/postings/studiothree/${LEVER_ID}`;
        const typedPage = `https://jobs.lever.co/studiothree/${LEVER_ID}`;

        beforeEach(() => {
            answers[typedApi] = real.leverGone;
            answers[typedPage] = { status: 404 };
            otherSpelling.mockImplementation(async (board) => ({ ...board, board: "StudioThree" }));
        });

        it("ante un 404 prueba la del directorio antes de decidir", async () => {
            answers[LEVER_API] = { body: real.leverOpen };
            await expect(checkPosting(typed)).resolves.toBe("OPEN");
            expect(otherSpelling).toHaveBeenCalledWith({ source: "lever", board: "studiothree", key: "lever:studiothree" });
        });

        it("cerrada solo si no está con ninguna de las dos", async () => {
            answers[LEVER_API] = real.leverGone;
            answers[LEVER_PAGE] = { status: 404 };
            await expect(checkPosting(typed)).resolves.toBe("CLOSED");
            // Con la del directorio, la página sigue abierta: es un aviso confidencial
            answers[LEVER_PAGE] = { body: "<h1>Dev</h1>" };
            await expect(checkPosting(typed)).resolves.toBe("UNKNOWN");
        });

        it("si no se puede saber si hay otra escritura, no está cerrada", async () => {
            otherSpelling.mockResolvedValue(undefined);
            await expect(checkPosting(typed)).resolves.toBe("UNKNOWN");
        });

        it("si la del link responde, el directorio no se mira", async () => {
            answers[LEVER_API] = { body: real.leverOpen };
            await checkPosting(LEVER);
            expect(otherSpelling).not.toHaveBeenCalled();
        });
    });

    it("Workable: un estado que no es 'published' no alcanza para cerrarla", async () => {
        for (const state of ["archived", "closed", "draft", undefined]) {
            answers[WORKABLE_API] = { body: { state } };
            await expect(checkPosting(WORKABLE)).resolves.toBe("UNKNOWN");
        }
    });

    it("SmartRecruiters: cerrada solo si dice que no está activa; un 400, 404 o 410 no alcanza", async () => {
        answers[SMART_API] = { body: { ...real.smartRecruitersOpen, active: false } };
        await expect(checkPosting(SMART)).resolves.toBe("CLOSED");
        for (const answer of [real.smartRecruitersUnknownId, { status: 404 }, { status: 410 }, { body: { ...real.smartRecruitersOpen, active: "false" } }]) {
            answers[SMART_API] = answer;
            await expect(checkPosting(SMART)).resolves.toBe("UNKNOWN");
        }
    });

    it("SmartRecruiters: el id del link puede ser el uuid", async () => {
        const uuid = real.smartRecruitersOpen.uuid;
        answers[`https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/${uuid}`] = { body: real.smartRecruitersOpen };
        await expect(checkPosting({ ...SMART, id: uuid })).resolves.toBe("OPEN");
    });

    it("Ashby: no estar en la lista nunca es estar cerrada", async () => {
        const [listed] = real.ashbyBoard.jobs;
        for (const answer of [{ body: { jobs: [] } }, { body: { jobs: [{ ...listed, id: "otro" }] } }, { body: { jobs: [{ ...listed, isListed: false }] } }, real.ashbyNoBoard]) {
            answers[ASHBY_API] = answer;
            await expect(checkPosting(ASHBY)).resolves.toBe("UNKNOWN");
        }
    });

    it("la empresa va escapada en el pedido", async () => {
        answers["https://api.ashbyhq.com/posting-api/job-board/Acme%20Labs"] = { body: real.ashbyBoard };
        await expect(checkPosting({ ...ASHBY, board: "Acme Labs" })).resolves.toBe("OPEN");
    });

    it("HiringRoom no se consulta", async () => {
        await expect(checkPosting({ source: "hiringroom", board: "fravega", id: "1" })).resolves.toBe("UNKNOWN");
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe("checkPosting de una oferta con dos avisos", () => {
    it("cerrada solo si lo están los dos", async () => {
        const open = { body: real.greenhouseOpen };
        const doubt = { status: 503 };
        const cases: [Answer, Answer, string][] = [
            [real.workableGone, real.greenhouseGone, "CLOSED"],
            [real.workableGone, open, "OPEN"],
            [real.workableGone, doubt, "UNKNOWN"],
            [doubt, real.greenhouseGone, "UNKNOWN"],
            [{ body: { state: "published" } }, real.greenhouseGone, "OPEN"],
        ];
        for (const [workable, greenhouse, liveness] of cases) {
            answers = { [WORKABLE_API]: workable, [GREENHOUSE_API]: greenhouse };
            await expect(checkPostings([WORKABLE, GREENHOUSE])).resolves.toBe(liveness);
        }
        await expect(checkPostings([])).resolves.toBe("UNKNOWN");
    });
});

describe("inspectPosting", () => {
    it("sin pedidos disponibles no pregunta, tampoco por la otra escritura", async () => {
        let left = 1;
        const takeRequest = () => left-- > 0;
        otherSpelling.mockImplementation(async (board) => ({ ...board, board: "Acme" }));
        answers[WORKABLE_API] = real.workableGone;
        await expect(inspectPosting(WORKABLE, { takeRequest })).resolves.toEqual({ liveness: "UNKNOWN", throttled: true });
        expect(asked()).toEqual([WORKABLE_API]);
        await expect(inspectPosting(WORKABLE, { takeRequest })).resolves.toEqual({ liveness: "UNKNOWN", throttled: true });
        expect(asked()).toEqual([WORKABLE_API]);
    });

    it("avisa si el portal pidió que se le pida menos", async () => {
        answers[WORKABLE_API] = real.workableThrottled;
        await expect(inspectPosting(WORKABLE)).resolves.toEqual({ liveness: "UNKNOWN", throttled: true });
        // También si lo dice la página de Lever
        answers[LEVER_API] = real.leverGone;
        answers[LEVER_PAGE] = { status: 429 };
        await expect(inspectPosting(LEVER)).resolves.toEqual({ liveness: "UNKNOWN", throttled: true });
        answers[WORKABLE_API] = { status: 503 };
        await expect(inspectPosting(WORKABLE)).resolves.toEqual({ liveness: "UNKNOWN", throttled: false });
    });
});
