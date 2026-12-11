import { describe, expect, it } from "vitest";
import {
    ORPHAN_GRACE_MS,
    decideSignIn,
    isReplaceableOrphan,
    isVerifiedEmailClaim,
    normalizeEmail,
    type EmailOwnerFacts,
    type SignInFacts,
} from "./signInPolicy";

/** Cuenta nueva de un proveedor OIDC con email verificado y sin nada previo en la base. */
const facts = (overrides: Partial<SignInFacts> = {}): SignInFacts => ({
    accountType: "oidc",
    emailVerified: true,
    email: "ana@example.com",
    accountOwnerId: null,
    sessionUserId: null,
    emailOwnerId: null,
    ...overrides,
});

describe("decideSignIn", () => {
    it("Google con email verificado y sin usuario previo: entra y se crea el usuario", () => {
        expect(decideSignIn(facts({ emailVerified: true }))).toEqual({ allowed: true });
    });

    it("Google sin email verificado no crea un usuario nuevo", () => {
        expect(decideSignIn(facts({ emailVerified: false }))).toEqual({ allowed: false, reason: "oauth_email_unverified" });
    });

    it("LinkedIn manda email_verified como booleano o como texto: los dos valen", () => {
        expect(decideSignIn(facts({ emailVerified: true }))).toEqual({ allowed: true });
        expect(decideSignIn(facts({ emailVerified: "true" }))).toEqual({ allowed: true });
    });

    it("LinkedIn sin email_verified (o con cualquier otro valor) no crea un usuario nuevo", () => {
        for (const emailVerified of [undefined, null, false, "false", "TRUE", 1, "yes"]) {
            expect(decideSignIn(facts({ emailVerified })), String(emailVerified)).toEqual({
                allowed: false,
                reason: "oauth_email_unverified",
            });
        }
    });

    it("una cuenta ya vinculada entra como siempre, diga lo que diga email_verified", () => {
        // Quien ya usa la app no se queda afuera porque el proveedor deje de mandar el claim
        for (const emailVerified of [true, false, undefined]) {
            expect(
                decideSignIn(facts({ accountOwnerId: "user-1", emailOwnerId: "user-1", emailVerified })),
                String(emailVerified)
            ).toEqual({ allowed: true });
        }
        expect(decideSignIn(facts({ accountOwnerId: "user-1", email: null }))).toEqual({ allowed: true });
    });

    it("si ya existe un usuario con ese email y la cuenta no está vinculada, no se vincula sola", () => {
        expect(decideSignIn(facts({ emailOwnerId: "user-1" }))).toEqual({ allowed: false, reason: "oauth_email_in_use" });
    });

    it("con el email sin verificar no se revela si ese email ya tiene cuenta", () => {
        expect(decideSignIn(facts({ emailOwnerId: "user-1", emailVerified: false }))).toEqual({
            allowed: false,
            reason: "oauth_email_unverified",
        });
    });

    it("sin email no se crea el usuario", () => {
        expect(decideSignIn(facts({ email: null }))).toEqual({ allowed: false, reason: "oauth_email_missing" });
    });

    it("con una sesión abierta, una cuenta sin vincular no se suma a ese usuario", () => {
        expect(decideSignIn(facts({ sessionUserId: "user-1" }))).toEqual({ allowed: false, reason: "oauth_session_active" });
    });

    it("con una sesión abierta, la cuenta de otro usuario tampoco entra", () => {
        expect(decideSignIn(facts({ sessionUserId: "user-1", accountOwnerId: "user-2" }))).toEqual({
            allowed: false,
            reason: "oauth_session_active",
        });
    });

    it("con una sesión abierta, volver a entrar con la cuenta propia sigue funcionando", () => {
        expect(decideSignIn(facts({ sessionUserId: "user-1", accountOwnerId: "user-1" }))).toEqual({ allowed: true });
    });

    it("un tipo de cuenta que la app no usa se rechaza en vez de saltear las reglas", () => {
        for (const accountType of ["credentials", "email", "webauthn", undefined]) {
            expect(decideSignIn(facts({ accountType })), String(accountType)).toEqual({
                allowed: false,
                reason: "oauth_unsupported",
            });
        }
        expect(decideSignIn(facts({ accountType: "oauth" }))).toEqual({ allowed: true });
    });
});

describe("isVerifiedEmailClaim", () => {
    it("solo acepta true o el texto \"true\"", () => {
        expect(isVerifiedEmailClaim(true)).toBe(true);
        expect(isVerifiedEmailClaim("true")).toBe(true);
        expect(isVerifiedEmailClaim("True")).toBe(false);
        expect(isVerifiedEmailClaim(1)).toBe(false);
        expect(isVerifiedEmailClaim(undefined)).toBe(false);
    });
});

describe("normalizeEmail", () => {
    it("recorta y pasa a minúsculas; lo que no es un texto con contenido da null", () => {
        expect(normalizeEmail("  Ana@Example.COM ")).toBe("ana@example.com");
        expect(normalizeEmail("   ")).toBeNull();
        expect(normalizeEmail(undefined)).toBeNull();
        expect(normalizeEmail(42)).toBeNull();
    });
});

describe("isReplaceableOrphan", () => {
    const now = new Date("2026-06-01T12:00:00.000Z");
    // Usuario que quedó con ese email y sin cuenta vinculada porque falló linkAccount
    const owner = (overrides: Partial<EmailOwnerFacts> = {}): EmailOwnerFacts => ({
        id: "u-huerfano",
        accounts: 0,
        hasPassword: false,
        role: "HUNTER",
        createdAt: new Date(now.getTime() - 10 * 60 * 1000),
        ...overrides,
    });
    const orphanFacts = (overrides: Partial<SignInFacts> = {}) => facts({ emailOwnerId: "u-huerfano", ...overrides });

    it("un usuario sin cuenta vinculada se reemplaza si el proveedor confirma el email", () => {
        expect(isReplaceableOrphan(orphanFacts(), owner(), now)).toBe(true);
        expect(isReplaceableOrphan(orphanFacts({ emailVerified: "true" }), owner(), now)).toBe(true);
    });

    it("nunca con un email que el proveedor no confirma", () => {
        for (const emailVerified of [false, undefined, null, "false", "yes"]) {
            expect(isReplaceableOrphan(orphanFacts({ emailVerified }), owner(), now), String(emailVerified)).toBe(false);
        }
    });

    it("no toca a un usuario que tiene alguna cuenta vinculada, contraseña o rol de admin", () => {
        expect(isReplaceableOrphan(orphanFacts(), owner({ accounts: 1 }), now)).toBe(false);
        expect(isReplaceableOrphan(orphanFacts(), owner({ hasPassword: true }), now)).toBe(false);
        expect(isReplaceableOrphan(orphanFacts(), owner({ role: "ADMIN" }), now)).toBe(false);
    });

    it("no toca a un usuario recién creado: puede ser un alta que todavía está vinculando su cuenta", () => {
        expect(isReplaceableOrphan(orphanFacts(), owner({ createdAt: new Date(now.getTime() - 5_000) }), now)).toBe(false);
        expect(isReplaceableOrphan(orphanFacts(), owner({ createdAt: new Date(now.getTime() - ORPHAN_GRACE_MS) }), now)).toBe(true);
    });

    it("solo en un alta: no con la cuenta ya vinculada, con una sesión abierta, con otro tipo de cuenta o con otro dueño", () => {
        expect(isReplaceableOrphan(orphanFacts({ accountOwnerId: "u-otro" }), owner(), now)).toBe(false);
        expect(isReplaceableOrphan(orphanFacts({ sessionUserId: "u-otro" }), owner(), now)).toBe(false);
        expect(isReplaceableOrphan(orphanFacts({ accountType: "email" }), owner(), now)).toBe(false);
        expect(isReplaceableOrphan(orphanFacts({ emailOwnerId: "u-otro" }), owner(), now)).toBe(false);
        expect(isReplaceableOrphan(orphanFacts({ email: null }), owner(), now)).toBe(false);
    });

    it("una vez reemplazado, decideSignIn deja crear el usuario de nuevo", () => {
        expect(decideSignIn(orphanFacts({ emailOwnerId: null }))).toEqual({ allowed: true });
    });
});
