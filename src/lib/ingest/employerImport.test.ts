import { describe, expect, it } from "vitest";
import { buildDirectory, cleanName, parseAtsScrapersCsv, parseCsv, parsePortalesEmpleo, serializeDirectory } from "./employerImport";

const co = (ats: string, board: string, name: string, fields: Record<string, unknown> = {}) => ({ ats, board, name, ...fields });
const as = (ats: string, slug: string, name: string, url = `https://example.com/${slug}`) => ({ ats, slug, name, url });

describe("cleanName", () => {
    it("junta espacios, saca caracteres de control y corta en 120", () => {
        expect(cleanName("  Acme\t\n Corp\u0000\u202E ", "acme")).toBe("Acme Corp");
        expect(cleanName("x".repeat(200), "acme")).toHaveLength(120);
    });

    it("sin nombre usa la empresa, sin el @eu", () => {
        expect(cleanName(" \u0007 ", "acme@eu")).toBe("acme");
    });
});

describe("parseCsv", () => {
    it("lee comillas, comas y saltos de línea dentro de un campo", () => {
        expect(parseCsv('name,slug,url\r\n"Acme, ""The"" Co",acme,https://x\n\n"Dos\nlíneas",dos,https://y\n')).toEqual([
            { name: 'Acme, "The" Co', slug: "acme", url: "https://x" },
            { name: "Dos\nlíneas", slug: "dos", url: "https://y" },
        ]);
    });
});

describe("parseAtsScrapersCsv", () => {
    it("devuelve las filas con su ATS, sin importar el orden de las columnas", () => {
        expect(parseAtsScrapersCsv("ashby", "url,slug,name\nhttps://x,acme,Acme\n")).toEqual([
            { ats: "ashby", name: "Acme", slug: "acme", url: "https://x" },
        ]);
    });

    it("falla si al encabezado le falta una columna", () => {
        expect(() => parseAtsScrapersCsv("lever", "name,board,url\nAcme,acme,https://x\n")).toThrow(/lever\.csv.*slug/);
        expect(() => parseAtsScrapersCsv("lever", "")).toThrow(/name, slug, url/);
    });
});

describe("parsePortalesEmpleo", () => {
    it("toma los portales de HiringRoom con su nombre; ni micrositios, ni avisos sueltos, ni otros links", () => {
        const readme = [
            "| [Frávega](https://fravega.hiringroom.com/jobs)      | 💼 Comercial |",
            "| [Coca-Cola FEMSA](https://Coca-ColaFEMSA.hiringroom.com/jobs/) | 💻 Tech |",
            "| [Medife](https://grupoaseconecta.hiringroom.com/jobs/microsite/medife) | 🏥 Salud |",
            "| Makro | [makrohr.hiringroom.com](https://makrohr.hiringroom.com/jobs/get_vacancy/678e9bdda536f48fbd9b3da6) |",
            "| [HiringRoom](https://www.hiringroom.com/jobs) | [Bumeran](https://www.bumeran.com.ar/) |",
        ].join("\n");

        expect(parsePortalesEmpleo(readme)).toEqual([
            ["hiringroom", "fravega", "Frávega"],
            ["hiringroom", "coca-colafemsa", "Coca-Cola FEMSA"],
        ]);
    });

    it("no sugiere una empresa con el portal apagado", () => {
        expect(parsePortalesEmpleo("[KPMG](https://kpmg.hiringroom.com/jobs) [UCA](https://uca.hiringroom.com/jobs)")).toEqual([["hiringroom", "uca", "UCA"]]);
    });
});

describe("buildDirectory", () => {
    it("suma los portales de HiringRoom en su lugar del orden, sin repetir", () => {
        const { rows, discarded } = buildDirectory(
            [co("lever", "acme", "Acme"), co("greenhouse", "stripe", "Stripe")],
            [],
            [["hiringroom", "uca", "UCA"], ["hiringroom", "fravega", " Frávega\t"], ["hiringroom", "uca", "UCA otra vez"]]
        );
        expect(rows).toEqual([
            ["greenhouse", "stripe", "Stripe"],
            ["hiringroom", "fravega", "Frávega"],
            ["hiringroom", "uca", "UCA"],
            ["lever", "acme", "Acme"],
        ]);
        expect(discarded.repeated).toBe(1);
    });

    it("descarta las retiradas (también si la trae la otra lista) y las inválidas, y marca las de Europa", () => {
        const { rows, discarded } = buildDirectory(
            [
                co("lever", "Acme", "Acme EU", { region: "eu" }),
                co("greenhouse", "stripe", "Stripe", { region: "eu" }),
                co("ashby", "gone", "Gone", { retired: true }),
                co("ashby", "mala empresa", "Mala"),
                co("recruitee", "otra", "Otra"),
            ],
            [as("ashby", "Gone", "Gone"), as("ashby", "marathon%20fusion", "Marathon"), as("ashby", "%zz", "Rota")]
        );
        expect(rows).toEqual([
            ["greenhouse", "stripe", "Stripe"],
            ["lever", "Acme@eu", "Acme EU"],
        ]);
        expect(discarded).toEqual({ retired: 1, retiredElsewhere: 1, invalid: 3, repeated: 0, otherAts: 1 });
    });

    it("la misma empresa en las dos listas queda una vez, con la fila de career-ops", () => {
        const { rows, discarded } = buildDirectory(
            [co("ashby", "DeepL", "DeepL"), co("lever", "acme", "Acme", { region: "eu" })],
            [
                as("ashby", "deepl", "Deepl SE"),
                // En la lista de Lever las europeas traen el link en la columna del slug
                as("lever", "https://jobs.eu.lever.co/acme", "Acme", "https://jobs.eu.lever.co/acme"),
                as("lever", "acme", "Acme US", "https://jobs.lever.co/acme"),
            ]
        );
        expect(rows).toEqual([
            ["ashby", "DeepL", "DeepL"],
            ["lever", "acme", "Acme US"],
            ["lever", "acme@eu", "Acme"],
        ]);
        expect(discarded.repeated).toBe(2);
    });

    it("de la segunda lista toma las mayúsculas del link cuando solo difieren en eso", () => {
        const { rows } = buildDirectory([], [as("ashby", "haast", "Haast", "https://jobs.ashbyhq.com/Haast")]);
        expect(rows).toEqual([["ashby", "Haast", "Haast"]]);
    });

    it("dentro de career-ops conserva las que solo difieren en mayúsculas", () => {
        const { rows } = buildDirectory([co("lever", "Twin", "A"), co("lever", "twin", "B"), co("lever", "twin", "B")], []);
        expect(rows).toHaveLength(2);
    });

    it("se escribe siempre igual, con una fila por línea", () => {
        const version = { "career-ops": "a", "ats-scrapers": "b" };
        const json = serializeDirectory(version, [["ashby", "a", "A"], ["ashby", "b", "B"]]);
        expect(JSON.parse(json)).toEqual({ version, rows: [["ashby", "a", "A"], ["ashby", "b", "B"]] });
        expect(json.split("\n")).toContain('["ashby","a","A"],');
    });
});
