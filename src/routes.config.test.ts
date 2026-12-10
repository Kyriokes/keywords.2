import { describe, expect, it } from "vitest";
import { decodePathname, hasRoleAccess, isPublicPath } from "./routes.config";

describe("isPublicPath", () => {
    it("los archivos que leen los buscadores se sirven sin sesión", () => {
        // Antes redirigían al login: Google no podía leer robots.txt ni el sitemap
        for (const path of ["/robots.txt", "/sitemap.xml", "/manifest.webmanifest", "/opengraph-image"]) {
            expect(isPublicPath(path), path).toBe(true);
        }
    });

    it("la portada, el login y las rutas de Auth.js son públicas", () => {
        expect(isPublicPath("/")).toBe(true);
        expect(isPublicPath("/login")).toBe(true);
        expect(isPublicPath("/api/auth/callback/google")).toBe(true);
    });

    it("lo demás pide sesión, aunque empiece parecido", () => {
        for (const path of ["/user/dashboard", "/admin", "/robots.txt.bak", "/api/feedback", "/api/authx"]) {
            expect(isPublicPath(path), path).toBe(false);
        }
    });
});

describe("decodePathname", () => {
    it("devuelve la ruta como la resuelve Next, con los %xx decodificados", () => {
        expect(decodePathname("/%61dmin")).toBe("/admin");
        expect(decodePathname("/user/dashboard")).toBe("/user/dashboard");
    });

    it("si no se puede decodificar deja la ruta como vino", () => {
        expect(decodePathname("/%E0%A4%A")).toBe("/%E0%A4%A");
        expect(decodePathname("/100%")).toBe("/100%");
    });
});

describe("hasRoleAccess", () => {
    it("el administrador entra a todo y cada rol a lo suyo", () => {
        expect(hasRoleAccess("/admin", "ADMIN")).toBe(true);
        expect(hasRoleAccess("/user/dashboard", "ADMIN")).toBe(true);
        expect(hasRoleAccess("/user/dashboard", "HUNTER")).toBe(true);
        expect(hasRoleAccess("/admin", "HUNTER")).toBe(false);
        expect(hasRoleAccess("/api/admin/ping", "HUNTER")).toBe(false);
        expect(hasRoleAccess("/user/dashboard", "RECRUITER")).toBe(false);
    });

    it("una sesión sin rol no pasa a las rutas con regla", () => {
        expect(hasRoleAccess("/user/dashboard", undefined)).toBe(false);
        expect(hasRoleAccess("/admin", undefined)).toBe(false);
    });

    it("las rutas sin regla de rol solo piden sesión", () => {
        expect(hasRoleAccess("/unauthorized", "HUNTER")).toBe(true);
        expect(hasRoleAccess("/users", "HUNTER")).toBe(true);
        expect(hasRoleAccess("/api/feedback", undefined)).toBe(true);
    });

    it("escribir la ruta con %xx no saltea la regla", () => {
        // Next sirve /admin para "/%61dmin": el control compara la ruta ya decodificada
        expect(hasRoleAccess("/%61dmin", "HUNTER")).toBe(false);
        expect(hasRoleAccess("/%61pi/admin/ping", "HUNTER")).toBe(false);
        expect(hasRoleAccess("/admin%2Fx", "HUNTER")).toBe(false);
        expect(hasRoleAccess("/%61dmin", "ADMIN")).toBe(true);
    });
});
