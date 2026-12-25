import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// Un directorio de ejemplo en lugar del real: así las pruebas de carga no dependen de qué empresas haya hoy
const directory = vi.hoisted(() => ({
    rows: [
        ["ashby", "DeepL", "DeepL"],
        ["greenhouse", "despegar", "Despegar"],
        ["lever", "Twin", "Twin Labs"],
        ["lever", "twin", "Twin Labs"],
        ["lever", "acme@eu", "Mercado Libre S.R.L."],
        ["workable", "meli", "MercadoLibre"],
        ["lever", "acmeco", "Acme Co"],
        ["lever", "Europa@eu", "Europa"],
    ],
}));
vi.mock("@/data/employers.json", () => ({ default: directory }));

import { canonicalBoard, otherSpelling, employerName, employersByName, rankEmployers, searchEmployers, type Employer } from "./employers";
import { parseAtsBoard } from "./sources";

const employer = (name: string, board: string): Employer => ({ source: "lever", board, name, follow: `lever:${board}` });

const rows: Employer[] = [
    employer("Grupo Despegar", "grupodespegar"),
    employer("Nodespe", "nodespe"),
    employer("Despegar Viajes", "despegarviajes"),
    employer("Despegar", "despegar"),
    employer("Globant", "globant"),
    employer("Ualá", "uala"),
];
const names = (found: Employer[]) => found.map((item) => item.name);

describe("rankEmployers", () => {
    it("ordena: empieza con, una palabra empieza con y contiene", () => {
        expect(names(rankEmployers(rows, "despe"))).toEqual(["Despegar", "Despegar Viajes", "Grupo Despegar", "Nodespe"]);
    });

    it("el nombre exacto va primero", () => {
        const exact = [employer("Data Labs", "datalabs"), employer("Big Data", "bigdata"), employer("Data", "data")];
        expect(names(rankEmployers(exact, "data"))).toEqual(["Data", "Data Labs", "Big Data"]);
    });

    it("no distingue mayúsculas ni acentos", () => {
        const expected = rankEmployers(rows, "despegar");
        expect(expected[0].name).toBe("Despegar");
        expect(rankEmployers(rows, "DESPEGAR")).toEqual(expected);
        expect(rankEmployers(rows, "  despegár ")).toEqual(expected);
        expect(names(rankEmployers(rows, "uala"))).toEqual(["Ualá"]);
    });

    it("con menos de 2 caracteres no busca", () => {
        expect(rankEmployers(rows, "d")).toEqual([]);
        expect(rankEmployers(rows, " d  ")).toEqual([]);
        expect(rankEmployers(rows, "")).toEqual([]);
    });

    it("respeta el límite", () => {
        expect(rankEmployers(rows, "despe", 2)).toHaveLength(2);
        expect(rankEmployers(rows, "despe", 0)).toEqual([]);
    });
});

describe("directorio", () => {
    it("searchEmployers devuelve la empresa con lo que hay que seguir", async () => {
        expect(await searchEmployers("despe")).toEqual([
            { source: "greenhouse", board: "despegar", name: "Despegar", follow: "greenhouse:despegar" },
        ]);
    });

    it("employersByName junta las distintas escrituras del nombre", async () => {
        expect((await employersByName("mercado libre")).map((item) => item.follow)).toEqual(["lever:acme@eu", "workable:meli"]);
        expect(await employersByName("Mercado")).toEqual([]);
        expect(await employersByName("  ")).toEqual([]);
    });

    const canonical = async (value: string) => (await canonicalBoard(parseAtsBoard(value)!)).board;

    it("canonicalBoard corrige las mayúsculas sin cambiar la identidad", async () => {
        expect(await canonicalBoard(parseAtsBoard("ashby:deepl")!)).toEqual({ source: "ashby", board: "DeepL", key: "ashby:deepl" });
        expect(await canonical("lever:europa@EU")).toBe("Europa@eu"); // el "@eu" no cuenta como minúsculas escritas
    });

    it("canonicalBoard no toca las mayúsculas que escribió el usuario", async () => {
        // El directorio puede tener en minúsculas una empresa que la API solo reconoce con mayúsculas
        expect(await canonical("lever:AcmeCo")).toBe("AcmeCo");
        expect(await canonical("ashby:DEEPL")).toBe("DEEPL");
        expect(await canonical("lever:ACME@EU")).toBe("ACME@eu");
    });

    it("canonicalBoard deja igual lo que no está, lo ambiguo y lo que ya está bien escrito", async () => {
        expect(await canonical("ashby:Otra")).toBe("Otra");
        expect(await canonical("greenhouse:DeepL")).toBe("DeepL"); // en otro ATS no vale
        expect(await canonical("lever:TWIN")).toBe("TWIN"); // hay "Twin" y "twin"
        expect(await canonical("lever:twin")).toBe("twin");
        expect(await canonical("lever:Twin")).toBe("Twin");
        expect(await canonical("lever:acme")).toBe("acme"); // "acme@eu" es otra empresa
    });

    it("employerName dice cómo se llama la empresa que se sigue, sin mirar mayúsculas", async () => {
        const [meli] = (await employersByName("mercado libre")).filter((item) => item.follow === "workable:meli");
        expect(await employerName("workable:MELI")).toBe(meli.name);
        expect(await employerName("lever:no-figura")).toBeNull();
    });
});

describe("otherSpelling", () => {
    const other = async (value: string) => (await otherSpelling(parseAtsBoard(value)!))?.board ?? null;

    it("da la única escritura distinta que tiene el directorio", async () => {
        expect(await other("ashby:Deepl")).toBe("DeepL");
        expect(await other("lever:AcmeCo")).toBe("acmeco");
        expect(await other("lever:europa@eu")).toBe("Europa@eu");
        expect(await other("lever:Twin")).toBe("twin");
    });

    it("null si no figura o si es la misma: no hay otra", async () => {
        expect(await otherSpelling(parseAtsBoard("lever:nadie")!)).toBeNull();
        expect(await otherSpelling(parseAtsBoard("ashby:DeepL")!)).toBeNull();
    });

    it("undefined si hay más de una distinta: no se sabe cuál es", async () => {
        expect(await otherSpelling(parseAtsBoard("lever:TWIN")!)).toBeUndefined();
    });
});
