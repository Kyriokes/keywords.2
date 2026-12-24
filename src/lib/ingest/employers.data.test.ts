import { describe, expect, it } from "vitest";
import data from "@/data/employers.json";
import { ATS_SOURCES, parseAtsBoard } from "./sources";

describe("src/data/employers.json", () => {
    const rows = data.rows as string[][];

    it("tiene más de 30.000 empresas, de los ATS que se consultan", () => {
        expect(rows.length).toBeGreaterThan(30_000);
        expect([...new Set(rows.map(([source]) => source))].sort()).toEqual([...ATS_SOURCES].sort());
    });

    it("todas las filas se pueden seguir tal como están", () => {
        const invalid = rows.filter(([source, board]) => parseAtsBoard(`${source}:${board}`)?.board !== board);
        expect(invalid.slice(0, 5)).toEqual([]);
    });

    it("los nombres vienen limpios y no hay filas repetidas", () => {
        const dirty = rows.filter(([, , name]) => !name || name.length > 120 || name !== name.replace(/[\p{Cc}\p{Cf}]|\s+/gu, " ").trim());
        expect(dirty.slice(0, 5)).toEqual([]);
        expect(new Set(rows.map(([source, board]) => `${source}:${board}`)).size).toBe(rows.length);
    });

    it("dice de qué commit salió cada lista", () => {
        expect(data.version["career-ops"]).toMatch(/^[0-9a-f]{40}$/);
        expect(data.version["ats-scrapers"]).toMatch(/^[0-9a-f]{40}$/);
        expect(data.version["portales-empleo"]).toMatch(/^[0-9a-f]{40}$/);
    });
});
