import { describe, expect, it } from "vitest";
import { planSeedAlias, planSeedKeyword } from "./seed-plan";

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

    it("no fusiona una entrada que un admin desaprobó", () => {
        expect(planSeedAlias({ ...owner("k-make"), source: "admin" }, "k-react")).toBe("unapproved");
        expect(planSeedAlias({ ...owner("k-make"), source: "seed" }, "k-react")).toBe("unapproved");
        expect(planSeedAlias({ ...owner("k-reactjs"), source: "user" }, "k-react")).toBe("merge");
    });

    it("no fusiona un término que un admin bloqueó: fusionarlo lo sacaría del bloqueo", () => {
        expect(planSeedAlias(owner("k-ruido", { isBlocked: true }), "k-react")).toBe("blocked");
    });
});

describe("planSeedKeyword", () => {
    const keyword = (extra: { isApproved?: boolean; isBlocked?: boolean; source?: string | null } = {}) => ({
        isApproved: false,
        isBlocked: false,
        source: "user",
        ...extra,
    });

    it("crea la entrada que no existe", () => {
        expect(planSeedKeyword(undefined)).toBe("create");
    });

    it("pasa a verificado el término que cargó un usuario", () => {
        expect(planSeedKeyword(keyword())).toBe("promote");
        expect(planSeedKeyword(keyword({ source: null }))).toBe("promote");
    });

    it("no toca una entrada ya verificada", () => {
        expect(planSeedKeyword(keyword({ isApproved: true, source: "seed" }))).toBe("keep");
        expect(planSeedKeyword(keyword({ isApproved: true, source: "admin" }))).toBe("keep");
    });

    it("respeta el bloqueo de un admin", () => {
        expect(planSeedKeyword(keyword({ isBlocked: true }))).toBe("blocked");
        expect(planSeedKeyword(keyword({ isBlocked: true, isApproved: true, source: "seed" }))).toBe("blocked");
    });

    it("no vuelve a aprobar lo que un admin desaprobó", () => {
        expect(planSeedKeyword(keyword({ source: "admin" }))).toBe("unapproved");
        // Sembrada y sin aprobar: solo pudo quedar así por una decisión de un admin
        expect(planSeedKeyword(keyword({ source: "seed" }))).toBe("unapproved");
        expect(planSeedKeyword(keyword({ source: "onet" }))).toBe("unapproved");
    });
});
