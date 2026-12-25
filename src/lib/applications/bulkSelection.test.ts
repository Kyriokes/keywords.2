import { describe, expect, it } from "vitest";
import type { GuardKind } from "@/lib/ingest/postingGuard";
import { QUEUE_PAGE_SIZE, bulkApprovalDescription, parseBulkApprovalIds, selectBulkApproval } from "./bulkSelection";

const offer = (id: string, score: number | null, applyMode: string | null = "EXTERNAL_FORM", status = "READY", postingWarnings: GuardKind[] = []) => ({
    id, score, applyMode, status, postingWarnings,
});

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

        expect(selection).toEqual({ ids: ["a", "b", "c", "d"], byAgent: 1, manual: 3, forAi: 0 });
    });

    it("cuenta las que traen texto dirigido a una IA, a la vista o escondido, y no las que solo mezclan letras", () => {
        const selection = selectBulkApproval(
            [
                offer("a", 80, "EXTERNAL_FORM", "READY", ["INSTRUCTION", "HIDDEN_HTML"]),
                offer("b", 80, "EXTERNAL_FORM", "READY", ["HIDDEN_HTML"]),
                offer("c", 80, "EXTERNAL_FORM", "READY", ["MIXED_SCRIPT"]),
                offer("d", 10, "EXTERNAL_FORM", "READY", ["INSTRUCTION"]),
            ],
            50
        );
        expect(selection).toMatchObject({ ids: ["a", "b", "c"], forAi: 2 });
    });
});

describe("bulkApprovalDescription", () => {
    it("no promete que Claude postula a las de envío manual", () => {
        const text = bulkApprovalDescription(50, { ids: ["a", "b", "c"], byAgent: 2, manual: 1, forAi: 0 });

        expect(text).toContain("match de 50% o más");
        expect(text).toMatch(/Claude completa 2/);
        expect(text).toMatch(/1 es de envío manual[^.]*la enviás vos/);
        expect(text).not.toMatch(/a todas/);
    });

    it("sin manuales dice que las completa Claude, y con todas manuales que ninguna", () => {
        expect(bulkApprovalDescription(60, { ids: ["a", "b"], byAgent: 2, manual: 0, forAi: 0 })).toMatch(/Claude completa las 2/);
        const allManual = bulkApprovalDescription(60, { ids: ["a", "b"], byAgent: 0, manual: 2, forAi: 0 });
        expect(allManual).toMatch(/Las 2 son de envío manual[^.]*las enviás vos/);
        expect(allManual).not.toMatch(/Claude completa/);
    });
});

describe("bulkApprovalDescription con avisos que le hablan a una IA", () => {
    it("dice cuántos son, y nada si no hay ninguno", () => {
        const describeWith = (total: number, forAi: number) =>
            bulkApprovalDescription(50, { ids: Array.from({ length: total }, (_, index) => `${index}`), byAgent: total, manual: 0, forAi });
        expect(describeWith(5, 3)).toMatch(/Claude completa las 5\. 3 traen texto dirigido a una IA: está marcado en la tarjeta\.$/);
        expect(describeWith(5, 1)).toContain("1 trae texto dirigido a una IA");
        expect(describeWith(1, 1)).toMatch(/Claude la completa\. Trae texto dirigido a una IA/);
        expect(describeWith(5, 0)).not.toContain("IA");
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
