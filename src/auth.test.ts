import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextAuthConfig } from "next-auth";

const db = vi.hoisted(() => ({
    account: { findUnique: vi.fn() },
    user: { findUnique: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    profile: { upsert: vi.fn() },
}));
const FIVE_MINUTES = 5 * 60 * 1000;
// Auth.js queda afuera: se prueba la configuración que la app le entrega
const nextAuth = vi.hoisted(() => ({ auth: vi.fn(), config: undefined as unknown, baseAdapter: { createUser: vi.fn(), getUser: vi.fn() } }));

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => nextAuth.baseAdapter }));
vi.mock("next-auth", () => ({
    default: (config: unknown) => {
        nextAuth.config = config;
        return { handlers: {}, auth: nextAuth.auth, signIn: vi.fn(), signOut: vi.fn() };
    },
}));

import "./auth";

const config = nextAuth.config as NextAuthConfig;
type SignInParams = Parameters<NonNullable<NonNullable<NextAuthConfig["callbacks"]>["signIn"]>>[0];

// Lo que Auth.js le pasa al callback: `account.type` es "oidc" para los dos proveedores
const googleAccount = {
    provider: "google",
    type: "oidc",
    providerAccountId: "108000000000000000001",
    access_token: "access",
    id_token: "id",
    token_type: "bearer",
    scope: "openid email profile",
    expires_at: 1_800_000_000,
} as SignInParams["account"];
const linkedinAccount = { provider: "linkedin", type: "oidc", providerAccountId: "li-AbC123", access_token: "access", id_token: "id" } as SignInParams["account"];

const googleProfile = (overrides: Record<string, unknown> = {}) => ({
    iss: "https://accounts.google.com",
    sub: "108000000000000000001",
    email: "ana@example.com",
    email_verified: true,
    name: "Ana",
    ...overrides,
});
const linkedinProfile = (overrides: Record<string, unknown> = {}) => ({
    iss: "https://www.linkedin.com/oauth",
    sub: "li-AbC123",
    email: "ana@example.com",
    name: "Ana",
    ...overrides,
});
// Sin cuenta vinculada, Auth.js arma el usuario desde el perfil, con un id al azar
const providerUser = { id: "00000000-0000-4000-8000-000000000000", email: "ana@example.com", name: "Ana" };

const signIn = (params: Partial<SignInParams>) => config.callbacks!.signIn!({ user: providerUser, account: googleAccount, ...params } as SignInParams);

beforeEach(() => {
    vi.resetAllMocks();
    nextAuth.auth.mockResolvedValue(null);
    db.account.findUnique.mockResolvedValue(null);
    db.user.findUnique.mockResolvedValue(null);
    db.profile.upsert.mockResolvedValue({ id: "profile-1" });
});

describe("alta del usuario", () => {
    const fromProvider = { id: providerUser.id, name: "Ana", email: "ana@example.com", image: "https://example.com/a.png", emailVerified: null };

    it("crea el usuario y su perfil en la misma escritura", async () => {
        const created = { id: "user-1", name: "Ana", email: "ana@example.com", image: null, emailVerified: null, role: "HUNTER" };
        db.user.create.mockResolvedValue(created);

        expect(await config.adapter!.createUser!(fromProvider)).toBe(created);
        expect(db.user.create).toHaveBeenCalledTimes(1);
        expect(db.user.create.mock.calls[0][0].data).toEqual({
            name: "Ana",
            email: "ana@example.com",
            image: "https://example.com/a.png",
            emailVerified: null,
            profile: { create: {} },
        });
        // El resto del adapter sigue siendo el de Prisma
        expect(config.adapter!.getUser).toBe(nextAuth.baseAdapter.getUser);
    });

    it("si la base falla, el error llega a Auth.js y no queda un usuario sin perfil", async () => {
        db.user.create.mockRejectedValue(new Error("conexión rechazada"));

        await expect(config.adapter!.createUser!(fromProvider)).rejects.toThrow("conexión rechazada");
        // El perfil ya no depende de un evento, que Auth.js deja fallar en silencio
        expect(config.events?.createUser).toBeUndefined();
    });

    it("quien ya tenía cuenta y quedó sin perfil lo recupera al entrar", async () => {
        db.account.findUnique.mockResolvedValue({ userId: "user-1" });

        expect(await signIn({ user: { id: "user-1", email: "ana@example.com" }, profile: googleProfile() })).toBe(true);
        expect(db.profile.upsert).toHaveBeenCalledTimes(1);
        expect(db.profile.upsert.mock.calls[0][0]).toMatchObject({ where: { userId: "user-1" }, create: { userId: "user-1" }, update: {} });
    });

    it("si no se puede asegurar el perfil, no entra", async () => {
        db.account.findUnique.mockResolvedValue({ userId: "user-1" });
        db.profile.upsert.mockRejectedValue(new Error("conexión rechazada"));

        await expect(signIn({ user: { id: "user-1", email: "ana@example.com" }, profile: googleProfile() })).rejects.toThrow(
            "conexión rechazada"
        );
    });

    it("para un usuario nuevo o un ingreso rechazado no toca perfiles", async () => {
        await signIn({ profile: googleProfile() });
        nextAuth.auth.mockResolvedValue({ user: { id: "user-1" } });
        db.account.findUnique.mockResolvedValue({ userId: "user-2" });
        await signIn({ user: { id: "user-2", email: "otra@example.com" }, profile: googleProfile() });

        expect(db.profile.upsert).not.toHaveBeenCalled();
    });
});

describe("duración de la sesión", () => {
    it("la cookie vence a los 7 días sin uso, igual en el proxy y en el servidor", async () => {
        const { default: authConfig } = await import("./auth.config");
        expect(authConfig.session).toEqual({ strategy: "jwt", maxAge: 7 * 24 * 60 * 60 });
        expect(config.session).toEqual(authConfig.session);
    });
});

describe("callback signIn", () => {
    it("Google con email verificado y sin usuario previo: deja crear el usuario", async () => {
        expect(await signIn({ profile: googleProfile() })).toBe(true);
        expect(db.account.findUnique.mock.calls[0][0].where).toEqual({
            provider_providerAccountId: { provider: "google", providerAccountId: "108000000000000000001" },
        });
        expect(db.user.findUnique.mock.calls[0][0].where).toEqual({ email: "ana@example.com" });
    });

    it("Google sin email verificado no crea un usuario", async () => {
        expect(await signIn({ profile: googleProfile({ email_verified: false }) })).toBe(
            "/login/oauth-error?reason=oauth_email_unverified"
        );
    });

    it("LinkedIn entra con email_verified como booleano o como texto", async () => {
        expect(await signIn({ account: linkedinAccount, profile: linkedinProfile({ email_verified: true }) })).toBe(true);
        expect(await signIn({ account: linkedinAccount, profile: linkedinProfile({ email_verified: "true" }) })).toBe(true);
    });

    it("LinkedIn sin email_verified no crea un usuario", async () => {
        expect(await signIn({ account: linkedinAccount, profile: linkedinProfile() })).toBe(
            "/login/oauth-error?reason=oauth_email_unverified"
        );
    });

    it("quien ya tiene la cuenta vinculada entra aunque el proveedor no mande email_verified", async () => {
        db.account.findUnique.mockResolvedValue({ userId: "user-1" });

        const user = { id: "user-1", email: "ana@example.com" };
        expect(await signIn({ user, profile: googleProfile({ email_verified: undefined }) })).toBe(true);
        // Con la cuenta ya vinculada el email no decide nada
        expect(db.user.findUnique).not.toHaveBeenCalled();
    });

    // Dueño del email tal como lo lee el callback
    const emailOwner = (overrides: Record<string, unknown> = {}) => ({
        id: "user-1",
        passwordHash: null,
        role: "HUNTER",
        createdAt: new Date(Date.now() - 60 * 60 * 1000),
        _count: { accounts: 1 },
        ...overrides,
    });

    it("si el email ya es de otro usuario no se vincula la cuenta: se avisa", async () => {
        db.user.findUnique.mockResolvedValue(emailOwner());

        expect(await signIn({ account: linkedinAccount, profile: linkedinProfile({ email_verified: true }) })).toBe(
            "/login/oauth-error?reason=oauth_email_in_use"
        );
        expect(db.user.deleteMany).not.toHaveBeenCalled();
    });

    it("un usuario que quedó sin cuenta vinculada por un alta fallida se borra y el alta sigue", async () => {
        db.user.findUnique.mockResolvedValue(emailOwner({ _count: { accounts: 0 } }));
        db.user.deleteMany.mockResolvedValue({ count: 1 });

        expect(await signIn({ profile: googleProfile() })).toBe(true);
        // La escritura repite las condiciones: si mientras tanto se vinculó una cuenta, no borra nada
        expect(db.user.deleteMany.mock.calls[0][0].where).toMatchObject({
            id: "user-1",
            accounts: { none: {} },
            passwordHash: null,
            role: { not: "ADMIN" },
        });
    });

    it("si el borrado del huérfano no ocurre (se vinculó una cuenta en el medio) se avisa como antes", async () => {
        db.user.findUnique.mockResolvedValue(emailOwner({ _count: { accounts: 0 } }));
        db.user.deleteMany.mockResolvedValue({ count: 0 });

        expect(await signIn({ profile: googleProfile() })).toBe("/login/oauth-error?reason=oauth_email_in_use");
    });

    it("un usuario sin cuenta no se borra si el email no viene verificado", async () => {
        db.user.findUnique.mockResolvedValue(emailOwner({ _count: { accounts: 0 } }));

        expect(await signIn({ account: linkedinAccount, profile: linkedinProfile() })).toBe(
            "/login/oauth-error?reason=oauth_email_unverified"
        );
        expect(db.user.deleteMany).not.toHaveBeenCalled();
    });

    it("el email se compara en minúsculas y sin espacios", async () => {
        await signIn({ user: { ...providerUser, email: undefined }, profile: googleProfile({ email: "  Ana@Example.com " }) });

        expect(db.user.findUnique.mock.calls[0][0].where).toEqual({ email: "ana@example.com" });
    });

    it("sin email no crea un usuario", async () => {
        expect(await signIn({ user: { ...providerUser, email: undefined }, profile: googleProfile({ email: undefined }) })).toBe(
            "/login/oauth-error?reason=oauth_email_missing"
        );
    });

    it("con una sesión abierta no suma una cuenta nueva a ese usuario", async () => {
        nextAuth.auth.mockResolvedValue({ user: { id: "user-1" } });

        expect(await signIn({ profile: googleProfile({ sub: "otra", email: "otra@example.com" }) })).toBe(
            "/login/oauth-error?reason=oauth_session_active"
        );
    });

    it("con una sesión abierta, volver a entrar con la cuenta propia funciona", async () => {
        nextAuth.auth.mockResolvedValue({ user: { id: "user-1" } });
        db.account.findUnique.mockResolvedValue({ userId: "user-1" });

        expect(await signIn({ user: { id: "user-1", email: "ana@example.com" }, profile: googleProfile() })).toBe(true);
    });
});

describe("callback jwt", () => {
    type JwtParams = Parameters<NonNullable<NonNullable<NextAuthConfig["callbacks"]>["jwt"]>>[0];
    const jwt = (params: Partial<JwtParams>) => config.callbacks!.jwt!(params as JwtParams);

    it("al iniciar sesión copia id y rol del usuario y anota cuándo se revisó, sin otra lectura", async () => {
        const before = Date.now();
        const token = await jwt({ token: { sub: "user-1" }, user: { id: "user-1", role: "ADMIN" }, trigger: "signIn" } as Partial<JwtParams>);

        expect(token).toMatchObject({ sub: "user-1", id: "user-1", role: "ADMIN" });
        expect(token!.roleCheckedAt).toBeGreaterThanOrEqual(before);
        expect(db.user.findUnique).not.toHaveBeenCalled();
    });

    it("una sesión revisada hace más de cinco minutos toma el rol actual de la base", async () => {
        db.user.findUnique.mockResolvedValue({ role: "ADMIN" });
        const stale = { sub: "user-1", id: "user-1", role: "HUNTER" as const, roleCheckedAt: Date.now() - FIVE_MINUTES - 1000 };

        expect(await jwt({ token: stale })).toMatchObject({ id: "user-1", role: "ADMIN" });
        expect(db.user.findUnique.mock.calls[0][0]).toEqual({ where: { id: "user-1" }, select: { role: true } });
    });

    it("dentro de los cinco minutos no consulta la base", async () => {
        const fresh = { sub: "user-1", id: "user-1", role: "HUNTER" as const, roleCheckedAt: Date.now() - 60_000 };

        expect(await jwt({ token: fresh })).toBe(fresh);
        expect(db.user.findUnique).not.toHaveBeenCalled();
    });

    it("si el usuario fue borrado la sesión deja de valer", async () => {
        db.user.findUnique.mockResolvedValue(null);

        expect(await jwt({ token: { sub: "user-1", id: "user-1", role: "ADMIN" } })).toBeNull();
    });

    it("el rol nunca sale de lo que manda el cliente al actualizar la sesión", async () => {
        db.user.findUnique.mockResolvedValue({ role: "HUNTER" });
        const token = await jwt({
            token: { sub: "user-1", id: "user-1", role: "HUNTER" },
            trigger: "update",
            session: { user: { role: "ADMIN" }, role: "ADMIN" },
        });

        expect(token).toMatchObject({ role: "HUNTER" });
    });
});
