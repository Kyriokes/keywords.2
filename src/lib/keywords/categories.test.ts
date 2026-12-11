import { describe, expect, it } from "vitest";
import { KEYWORD_CATEGORIES, isTechnologyCategory } from "./categories";

describe("isTechnologyCategory", () => {
    it("cuenta lenguajes, frameworks, datos, cloud y herramientas; no metodologías ni habilidades", () => {
        expect(KEYWORD_CATEGORIES.filter(isTechnologyCategory)).toEqual(["LENGUAJE", "FRAMEWORK", "DATOS", "CLOUD_DEVOPS", "HERRAMIENTA"]);
    });

    it("una categoría desconocida o vacía no es una tecnología", () => {
        expect(isTechnologyCategory("IDIOMA")).toBe(false);
        expect(isTechnologyCategory(null)).toBe(false);
        expect(isTechnologyCategory(undefined)).toBe(false);
    });
});
