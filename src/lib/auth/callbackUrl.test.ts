import { describe, expect, it } from "vitest";
import { firstParam, safeCallbackUrl } from "./callbackUrl";

const DEFAULT = "/user/dashboard";

describe("safeCallbackUrl", () => {
    it("respeta una ruta propia, con su búsqueda y su ancla", () => {
        expect(safeCallbackUrl("/user/connect")).toBe("/user/connect");
        expect(safeCallbackUrl("/user/queue?tab=pendientes&page=2#fila")).toBe("/user/queue?tab=pendientes&page=2#fila");
        expect(safeCallbackUrl("/admin")).toBe("/admin");
    });

    it("sin destino va al panel", () => {
        expect(safeCallbackUrl(undefined)).toBe(DEFAULT);
        expect(safeCallbackUrl("")).toBe(DEFAULT);
    });

    it("nunca devuelve un destino fuera del sitio", () => {
        const hostile = [
            "https://evil.example",
            "http://evil.example/user/dashboard",
            "//evil.example",
            "///evil.example",
            "/\\evil.example",
            "\\\\evil.example",
            "/\t/evil.example",
            "/\n/evil.example",
            "/x/..//evil.example",
            "/..//evil.example",
            "javascript:alert(1)",
            "user/dashboard",
            " /user/dashboard",
        ];
        for (const value of hostile) {
            expect(safeCallbackUrl(value), JSON.stringify(value)).toBe(DEFAULT);
        }
    });

    it("no vuelve al login ni a una API después de entrar", () => {
        for (const value of ["/login", "/login?callbackUrl=%2Fuser", "/login/oauth-error", "/api/auth/signout", "/api/feedback"]) {
            expect(safeCallbackUrl(value), value).toBe(DEFAULT);
        }
        // Una ruta que solo empieza parecido sí es propia
        expect(safeCallbackUrl("/loginx")).toBe("/loginx");
    });

    it("si el parámetro viene repetido usa el primero", () => {
        expect(safeCallbackUrl(["/user/stats", "https://evil.example"])).toBe("/user/stats");
        expect(safeCallbackUrl(["https://evil.example", "/user/stats"])).toBe(DEFAULT);
    });
});

describe("firstParam", () => {
    it("devuelve el único valor o el primero de los repetidos", () => {
        expect(firstParam("a")).toBe("a");
        expect(firstParam(["a", "b"])).toBe("a");
        expect(firstParam(undefined)).toBeUndefined();
        expect(firstParam([])).toBeUndefined();
    });
});
