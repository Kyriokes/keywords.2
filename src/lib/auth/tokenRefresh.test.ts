import { describe, expect, it, vi } from "vitest";
import type { JWT } from "next-auth/jwt";
import { isSessionCookieName, refreshTokenRole, ROLE_REFRESH_INTERVAL_MS } from "./tokenRefresh";

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const token = (overrides: Partial<JWT> = {}): JWT => ({ sub: "user-1", id: "user-1", role: "HUNTER", ...overrides });
const found = (role: "ADMIN" | "HUNTER") => vi.fn().mockResolvedValue({ role });

describe("refreshTokenRole", () => {
    it("un token revisado hace poco se usa tal cual, sin ir a la base", async () => {
        const loadUser = found("ADMIN");
        const fresh = token({ roleCheckedAt: NOW - ROLE_REFRESH_INTERVAL_MS + 1000 });

        expect(await refreshTokenRole(fresh, loadUser, NOW)).toBe(fresh);
        expect(loadUser).not.toHaveBeenCalled();
    });

    it("pasado el intervalo relee el rol: un ascenso o una baja de rol llegan sin volver a entrar", async () => {
        const stale = token({ roleCheckedAt: NOW - ROLE_REFRESH_INTERVAL_MS });
        const loadUser = found("ADMIN");

        expect(await refreshTokenRole(stale, loadUser, NOW)).toEqual({ ...stale, role: "ADMIN", roleCheckedAt: NOW });
        expect(loadUser).toHaveBeenCalledWith("user-1");

        const exAdmin = token({ role: "ADMIN", roleCheckedAt: NOW - ROLE_REFRESH_INTERVAL_MS - 1 });
        expect(await refreshTokenRole(exAdmin, found("HUNTER"), NOW)).toMatchObject({ role: "HUNTER", roleCheckedAt: NOW });
    });

    it("una sesión emitida antes de este control se revisa en su primer uso y sigue abierta", async () => {
        expect(await refreshTokenRole(token(), found("HUNTER"), NOW)).toEqual({ ...token(), roleCheckedAt: NOW });
    });

    it("si el usuario ya no existe devuelve null: la sesión deja de valer", async () => {
        const loadUser = vi.fn().mockResolvedValue(null);

        expect(await refreshTokenRole(token({ role: "ADMIN" }), loadUser, NOW)).toBeNull();
    });

    it("si la base falla no cierra la sesión: deja el token como estaba y reintenta la próxima vez", async () => {
        const stale = token({ roleCheckedAt: NOW - ROLE_REFRESH_INTERVAL_MS * 3 });
        const loadUser = vi.fn().mockRejectedValue(new Error("conexión rechazada"));
        const onError = vi.fn();

        expect(await refreshTokenRole(stale, loadUser, NOW, onError)).toBe(stale);
        expect(onError).toHaveBeenCalledTimes(1);
    });

    it("busca por el id del token y, si falta, por sub", async () => {
        const loadUser = found("HUNTER");
        await refreshTokenRole({ sub: "user-9", role: "HUNTER" }, loadUser, NOW);

        expect(loadUser).toHaveBeenCalledWith("user-9");
    });

    it("un token que no dice de quién es no vale", async () => {
        const loadUser = found("ADMIN");

        expect(await refreshTokenRole({ role: "ADMIN" } as JWT, loadUser, NOW)).toBeNull();
        expect(loadUser).not.toHaveBeenCalled();
    });

    it("una marca de revisión en el futuro no cuenta como reciente", async () => {
        const loadUser = found("HUNTER");
        await refreshTokenRole(token({ roleCheckedAt: NOW + 60_000 }), loadUser, NOW);

        expect(loadUser).toHaveBeenCalledTimes(1);
    });
});

describe("isSessionCookieName", () => {
    it("reconoce la cookie de sesión de Auth.js, segura o no, entera o en partes", () => {
        for (const name of ["authjs.session-token", "__Secure-authjs.session-token", "authjs.session-token.0", "__Secure-authjs.session-token.12"]) {
            expect(isSessionCookieName(name), name).toBe(true);
        }
    });

    it("no confunde otras cookies", () => {
        for (const name of ["authjs.csrf-token", "authjs.callback-url", "authjs.session-token.x", "xauthjs.session-token", "session"]) {
            expect(isSessionCookieName(name), name).toBe(false);
        }
    });
});
