import { describe, expect, it } from "vitest";
import { QUEUE_PAGE_SIZE, bulkApprovalDescription, parseBulkApprovalIds, selectBulkApproval } from "./bulkSelection";

const offer = (id: string, score: number | null, applyMode: string | null = "EXTERNAL_FORM", status = "READY") => ({ id, score, applyMode, status });

describe("selectBulkApproval", () => {
    it("elige las ofertas por aprobar que se ven con match igual o mayor al pedido", () => {
        const selection = selectBulkApproval(
            [offer("a", 80), offer("b", 50), offer("c", 49), offer("sin-match", null), offer("ya-aprobada", 90, "EXTERNAL_FORM", "APPROVED")],
            50
        );

        expect(selection.ids).toEqual(["a", "b"]);
    });

    it("separa las que completa el agente de las que tiene que enviar el usuario", () => {
        const selection = selectBulkApproval(
            [offer("a", 80), offer("b", 70, "UNSUPPORTED"), offer("c", 60, "EASY_APPLY_MANUAL"), offer("d", 60, null)],
            50
        );

        expect(selection).toEqual({ ids: ["a", "b", "c", "d"], byAgent: 1, manual: 3 });
    });
});

describe("bulkApprovalDescription", () => {
    it("no promete que Claude postula a las de envío manual", () => {
        const text = bulkApprovalDescription(50, { ids: ["a", "b", "c"], byAgent: 2, manual: 1 });

        expect(text).toContain("match de 50% o más");
        expect(text).toMatch(/Claude completa 2/);
        expect(text).toMatch(/1 es de envío manual[^.]*la enviás vos/);
        expect(text).not.toMatch(/a todas/);
    });

    it("sin manuales dice que las completa Claude, y con todas manuales que ninguna", () => {
        expect(bulkApprovalDescription(60, { ids: ["a", "b"], byAgent: 2, manual: 0 })).toMatch(/Claude completa las 2/);
        const allManual = bulkApprovalDescription(60, { ids: ["a", "b"], byAgent: 0, manual: 2 });
        expect(allManual).toMatch(/Las 2 son de envío manual[^.]*las enviás vos/);
        expect(allManual).not.toMatch(/Claude completa/);
    });
});

describe("parseBulkApprovalIds", () => {
    it("acepta una lista de ids de texto, sin repetidos", () => {
        expect(parseBulkApprovalIds(["a", "b", "a"])).toEqual(["a", "b"]);
    });

    it("rechaza lo que no es una lista acotada de textos cortos", () => {
        const tooMany = Array.from({ length: QUEUE_PAGE_SIZE + 1 }, (_, index) => `id-${index}`);
        for (const value of [undefined, null, "a", [], [""], ["a", 7], [{ not: "" }], ["x".repeat(101)], tooMany]) {
            expect(parseBulkApprovalIds(value), JSON.stringify(value)?.slice(0, 40)).toBeNull();
        }
    });

    it("acepta hasta lo que la cola muestra de una vez", () => {
        const page = Array.from({ length: QUEUE_PAGE_SIZE }, (_, index) => `id-${index}`);
        expect(parseBulkApprovalIds(page)).toHaveLength(QUEUE_PAGE_SIZE);
    });
});
