import { afterEach, describe, expect, it, vi } from "vitest";
import { matchByRequirements, matchReaches, offerSections, scoreOffer } from "./match";
import type { OfferTech } from "./prepare";

const tech = (...names: string[]): OfferTech[] => names.map((name) => ({ id: name.toLowerCase(), name, category: "LENGUAJE" }));
/** Cada palabra en mayúsculas es una tecnología. */
const detect = vi.fn(async (text: string) => tech(...(text.match(/\b[A-Z]{2,}\b/g) ?? [])));
const names = (keywords: OfferTech[]) => keywords.map((keyword) => keyword.name);

afterEach(() => {
    vi.unstubAllEnvs();
    detect.mockClear();
});

describe("matchByRequirements", () => {
    it("está apagado salvo que la variable valga 1", () => {
        vi.stubEnv("MATCH_BY_REQUIREMENTS", undefined);
        expect(matchByRequirements()).toBe(false);
        for (const value of ["", "0", "true", "si", "11"]) {
            vi.stubEnv("MATCH_BY_REQUIREMENTS", value);
            expect(matchByRequirements(), value).toBe(false);
        }
        vi.stubEnv("MATCH_BY_REQUIREMENTS", "1");
        expect(matchByRequirements()).toBe(true);
    });
});

describe("offerSections", () => {
    it("reparte las tecnologías de la oferta; una que está en las dos secciones es obligatoria", async () => {
        const all = tech("REACT", "NODE", "KAFKA", "PHP");
        const { required, preferred } = await offerSections("Usamos PHP.\nRequisitos\n- REACT\n- NODE\nDeseables\n- KAFKA\n- NODE", all, detect);
        expect([names(required), names(preferred)]).toEqual([["REACT", "NODE"], ["KAFKA"]]);
    });

    it("lo que el usuario sacó de la oferta no vuelve a entrar", async () => {
        const { required } = await offerSections("Requisitos\n- REACT\n- NODE", tech("REACT"), detect);
        expect(names(required)).toEqual(["REACT"]);
    });

    it("sin secciones no le pregunta nada al diccionario", async () => {
        expect(await offerSections("Usamos REACT y NODE.", tech("REACT", "NODE"), detect)).toEqual({ required: [], preferred: [] });
        expect(detect).not.toHaveBeenCalled();
    });
});

describe("scoreOffer", () => {
    const all = tech("REACT", "NODE", "TS", "KAFKA", "GO");
    const input = { all, required: all.slice(0, 3), preferred: all.slice(3), cvKeywordIds: ["react", "node", "ts"] };

    it("apagado, el match es el de siempre; encendido, el de las obligatorias", () => {
        expect(scoreOffer(input, false)).toEqual({ score: 60, plain: 60 });
        expect(scoreOffer(input, true)).toEqual({ score: 100, plain: 60 });
    });
});

describe("matchReaches", () => {
    it("pide que lleguen los dos números", () => {
        expect(matchReaches({ score: 80, plain: 80 }, 80)).toBe(true);
        expect(matchReaches({ score: 100, plain: 79 }, 80)).toBe(false);
        expect(matchReaches({ score: 79, plain: 100 }, 80)).toBe(false);
        expect(matchReaches({ score: null, plain: null }, 0)).toBe(false);
    });
});
