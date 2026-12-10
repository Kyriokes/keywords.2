import { describe, expect, it } from "vitest";
import { planSeedAlias } from "./seed-plan";

const owner = (keywordId: string, extra: { isApproved?: boolean; isBlocked?: boolean } = {}) => ({
    keywordId,
    isApproved: false,
    isBlocked: false,
    ...extra,
});

describe("planSeedAlias", () => {
    it("crea el alias que no tiene nadie", () => {
        expect(planSeedAlias(undefined, "k-react")).toBe("create");
    });

    it("deja el alias que ya es de la entrada", () => {
        expect(planSeedAlias(owner("k-react", { isApproved: true }), "k-react")).toBe("keep");
    });

    it("no pisa el alias de otra entrada verificada", () => {
        expect(planSeedAlias(owner("k-preact", { isApproved: true }), "k-react")).toBe("conflict");
    });

    it("fusiona el término sin verificar que tenía el alias", () => {
        expect(planSeedAlias(owner("k-reactjs"), "k-react")).toBe("merge");
    });

    it("no fusiona un término que un admin bloqueó: fusionarlo lo sacaría del bloqueo", () => {
        expect(planSeedAlias(owner("k-ruido", { isBlocked: true }), "k-react")).toBe("blocked");
    });
});
