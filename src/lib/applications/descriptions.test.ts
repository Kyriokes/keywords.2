import { describe, expect, it, vi } from "vitest";
import { DESCRIPTIONS_BATCH_SIZE, fetchDescriptionsInBatches, parseDescriptionIds } from "./descriptions";

describe("parseDescriptionIds", () => {
    it("acepta un lote de ids y saca los repetidos", () => {
        expect(parseDescriptionIds(["a", "b", "a"])).toEqual(["a", "b"]);
        expect(parseDescriptionIds([])).toEqual([]);
        expect(parseDescriptionIds(Array.from({ length: DESCRIPTIONS_BATCH_SIZE }, (_, index) => `id-${index}`))).toHaveLength(DESCRIPTIONS_BATCH_SIZE);
    });

    it("rechaza lo que no es una lista de ids del tamaño de un lote", () => {
        const tooMany = Array.from({ length: DESCRIPTIONS_BATCH_SIZE + 1 }, (_, index) => `id-${index}`);
        for (const ids of [undefined, null, "a", { length: 1 }, [7], [{ not: "" }], [""], ["x".repeat(65)], tooMany]) {
            expect(parseDescriptionIds(ids)).toBeNull();
        }
    });
});

describe("fetchDescriptionsInBatches", () => {
    it("pide las descripciones de a lotes, uno detrás de otro, y las junta", async () => {
        const ids = Array.from({ length: DESCRIPTIONS_BATCH_SIZE * 2 + 20 }, (_, index) => `id-${index}`);
        let inFlight = 0;
        const fetchBatch = vi.fn(async (batch: string[]) => {
            expect(++inFlight).toBe(1);
            await Promise.resolve();
            inFlight--;
            return Object.fromEntries(batch.map((id) => [id, `texto de ${id}`]));
        });

        const descriptions = await fetchDescriptionsInBatches(ids, fetchBatch);

        expect(fetchBatch.mock.calls.map(([batch]) => batch.length)).toEqual([DESCRIPTIONS_BATCH_SIZE, DESCRIPTIONS_BATCH_SIZE, 20]);
        expect(Object.keys(descriptions)).toHaveLength(ids.length);
        expect(descriptions["id-119"]).toBe("texto de id-119");
    });

    it("sin ids no pide nada", async () => {
        const fetchBatch = vi.fn();

        expect(await fetchDescriptionsInBatches([], fetchBatch)).toEqual({});
        expect(fetchBatch).not.toHaveBeenCalled();
    });
});
