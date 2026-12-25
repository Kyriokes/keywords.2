import { describe, expect, it } from "vitest";
import { compareMatches, lowMatchNote, type ComparedOffer } from "./matchComparison";

const offer = (company: string, plain: number | null, score: number | null, minScore = 40): ComparedOffer => ({
    company, title: "Backend Developer", minScore, plain, score, required: ["Java", "SQL"], preferred: ["Docker"],
});
const line = (lines: string[], start: string) => lines.find((text) => text.startsWith(start));

describe("compareMatches", () => {
    const offers = [
        offer("Sube y entra", 20, 100),
        offer("Sube", 60, 75),
        offer("Baja y sale", 50, 25),
        offer("Igual", 80, 80),
        offer("Baja de la aprobación", 90, 70),
        offer("Sin match", null, null),
        // A una Senior se le pide más: con 50 no entraba y con 55 tampoco
        offer("Senior", 50, 55, 60),
    ];

    it("cuenta cuáles suben, bajan, entran, salen y se aprobarían solas", () => {
        const lines = compareMatches(offers, 80);
        expect(line(lines, "Suben")).toBe("Suben: 3 · bajan: 2 · quedan igual: 1 · sin tecnologías para comparar: 1");
        expect(line(lines, "Cola")).toBe("Cola, por el match mínimo: entrarían 1 (podrían ser más) · saldrían 1");
        expect(line(lines, "Aprobadas")).toBe("Aprobadas solas, por el match (desde 80%): de más 0 · de menos 1");
    });

    it("nunca aprueba de más: ni con el match nuevo alto ni con un mínimo de aprobación más bajo que el de la cola", () => {
        const gains = [offer("A", 20, 100), offer("B", 35, 100), offer("C", 79, 100)];
        for (const autoApprove of [30, 80]) expect(line(compareMatches(gains, autoApprove), "Aprobadas")).toContain("de más 0 ·");
    });

    it("lista los cambios más grandes, hasta 10, con los dos números", () => {
        const many = Array.from({ length: 12 }, (_, i) => offer(`Empresa ${i}`, 50, 50 + i));
        const lines = compareMatches([...many, offer("Baja", 90, 10)], null);
        const changes = lines.filter((text) => text.startsWith("- "));
        expect(changes).toHaveLength(10);
        expect(changes[0]).toBe("- Baja · Backend Developer: 90% → 10%");
        expect(changes[1]).toBe("- Empresa 11 · Backend Developer: 50% → 61%");
        expect(line(lines, "Aprobadas")).toBe("Aprobadas solas: ninguna, tenés apagada la aprobación automática.");
    });

    it("debajo de cada cambio dice qué leyó como obligatorio y qué como deseable", () => {
        const names = Array.from({ length: 14 }, (_, i) => `Tec${i + 1}`);
        const lines = compareMatches([{ ...offer("A", 10, 90), required: names }, { ...offer("B", 10, 80), required: ["Go\u001b[2J"], preferred: [] }, offer("Igual", 80, 80)], null);
        const start = lines.findIndex((text) => text.startsWith("- A"));
        expect(lines.slice(start)).toEqual([
            "- A · Backend Developer: 10% → 90%",
            `  obligatorias: ${names.slice(0, 12).join(", ")} y 2 más`,
            "  deseables: Docker",
            "- B · Backend Developer: 10% → 80%",
            "  obligatorias: Go [2J",
            "  deseables: ninguna",
        ]);
    });

    it("la empresa y el puesto van en un renglón corto, sin caracteres que muevan la terminal", () => {
        const [change] = compareMatches([{ ...offer("Acme\u001b[2J\nX", 10, 90), title: "a".repeat(200) }], null).filter((text) => text.startsWith("- "));
        expect(change).not.toMatch(/[\u0000-\u001f]/);
        expect(change.length).toBeLessThan(150);
    });

    it("sin cambios no lista nada", () => {
        expect(compareMatches([offer("Igual", 80, 80)], null).some((text) => text.startsWith("- "))).toBe(false);
    });
});

describe("lowMatchNote", () => {
    it("aclara que las descartadas son todas, no de las comparadas", () => {
        expect(lowMatchNote(1)).toContain("Aparte de las comparadas, hay 1 oferta que la búsqueda descartó por match bajo (cuenta todas las que siguen anotadas");
        expect(lowMatchNote(7)).toContain("Aparte de las comparadas, hay 7 ofertas que la búsqueda descartó por match bajo (cuenta todas las que siguen anotadas");
        expect(lowMatchNote(7)).toContain("podrían entrar más");
        expect(lowMatchNote(0)).not.toMatch(/\d/);
    });
});
