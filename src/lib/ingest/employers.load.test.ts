import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/data/employers.json", () => ({
    get default(): never {
        throw new Error("no se pudo leer el directorio");
    },
}));

import { canonicalBoard, otherSpelling } from "./employers";
import { parseAtsBoard } from "./sources";

describe("directorio que no carga", () => {
    it("canonicalBoard devuelve la empresa como está", async () => {
        const board = parseAtsBoard("ashby:deepl")!;
        expect(await canonicalBoard(board)).toEqual(board);
    });

    it("otherSpelling dice que no se sabe, que no es lo mismo que no haya otra", async () => {
        expect(await otherSpelling(parseAtsBoard("ashby:deepl")!)).toBeUndefined();
    });
});
