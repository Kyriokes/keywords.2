import { describe, expect, it } from "vitest";
import { companyKey } from "./company";

describe("companyKey", () => {
    it("iguala mayúsculas, acentos, espacios y signos", () => {
        expect(companyKey("Mercado Libre")).toBe("mercadolibre");
        // Lever y Ashby mandan el nombre del board en vez del nombre comercial
        expect(companyKey("mercadolibre")).toBe("mercadolibre");
        expect(companyKey("  MERCADO-LIBRE ")).toBe("mercadolibre");
        expect(companyKey("Globant.")).toBe("globant");
        expect(companyKey("Café & Código")).toBe("cafecodigo");
        expect(companyKey("Despegar.com")).toBe("despegarcom");
    });

    it("no cuenta los sufijos societarios", () => {
        const names = [
            "Acme Inc",
            "Acme, Inc.",
            "ACME LLC",
            "Acme S.A.",
            "Acme SA",
            "Acme S.R.L.",
            "Acme SRL",
            "Acme Ltd.",
            "Acme GmbH",
            "Acme Corp.",
            "Acme S.A.S.",
            "Acme S.A. de C.V.",
            "Acme Pty Ltd",
            "acme-inc",
        ];
        for (const name of names) expect(companyKey(name), name).toBe("acme");
    });

    it("el sufijo solo se quita del final", () => {
        expect(companyKey("SA Recycling")).toBe("sarecycling");
        expect(companyKey("Inc Magazine")).toBe("incmagazine");
    });

    it("un nombre que es todo sufijo se deja entero", () => {
        expect(companyKey("Co")).toBe("co");
        expect(companyKey("S.A.")).toBe("sa");
    });

    it("empresas distintas siguen teniendo claves distintas", () => {
        expect(companyKey("Acme Labs")).not.toBe(companyKey("Acme"));
        expect(companyKey("Acme 12")).not.toBe(companyKey("Acme 13"));
    });

    it("sin nombre no hay clave", () => {
        expect(companyKey(null)).toBeNull();
        expect(companyKey(undefined)).toBeNull();
        expect(companyKey("   ")).toBeNull();
        expect(companyKey("***")).toBeNull();
    });

    it("conserva los nombres en otros alfabetos", () => {
        expect(companyKey("Яндекс")).toBe("яндекс");
    });
});
