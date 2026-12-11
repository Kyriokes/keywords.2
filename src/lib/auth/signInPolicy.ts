// Reglas del ingreso con un proveedor externo, sin base ni Auth.js: se prueban solas.
// Corren en el callback `signIn`, antes de que Auth.js cree un usuario o vincule una cuenta.

/** Lo que se sabe del ingreso antes de decidir. */
export type SignInFacts = {
    /** `account.type`. Google y LinkedIn llegan como "oidc", no como "oauth". */
    accountType: string | undefined;
    /** Claim `email_verified` del perfil, tal como lo manda el proveedor. */
    emailVerified: unknown;
    /** Email del perfil ya normalizado; null si el proveedor no lo mandó. */
    email: string | null;
    /** Usuario que ya tiene vinculada esta cuenta del proveedor. */
    accountOwnerId: string | null;
    /** Usuario de la sesión abierta en el navegador, si hay una. */
    sessionUserId: string | null;
    /** Usuario que ya existe con ese email (solo cuenta si la cuenta todavía no está vinculada). */
    emailOwnerId: string | null;
};

export const SIGN_IN_DENIALS = [
    "oauth_unsupported",
    "oauth_session_active",
    "oauth_email_missing",
    "oauth_email_unverified",
    "oauth_email_in_use",
] as const;

export type SignInDenial = (typeof SIGN_IN_DENIALS)[number];

export type SignInDecision = { allowed: true } | { allowed: false; reason: SignInDenial };

const deny = (reason: SignInDenial): SignInDecision => ({ allowed: false, reason });

/** Google manda `email_verified` como booleano; LinkedIn a veces como el texto "true". */
export const isVerifiedEmailClaim = (value: unknown) => value === true || value === "true";

export const normalizeEmail = (value: unknown): string | null => {
    if (typeof value !== "string") return null;
    return value.trim().toLowerCase() || null;
};

export function decideSignIn(facts: SignInFacts): SignInDecision {
    // Un tipo que la app no usa se rechaza: dejarlo pasar es lo que antes salteaba todas las reglas
    if (facts.accountType !== "oidc" && facts.accountType !== "oauth") return deny("oauth_unsupported");

    // Con una sesión abierta, Auth.js sumaría la cuenta nueva a ese usuario sin preguntar
    if (facts.sessionUserId && facts.accountOwnerId !== facts.sessionUserId) return deny("oauth_session_active");

    // Quien ya tiene la cuenta vinculada entra como siempre
    if (facts.accountOwnerId) return { allowed: true };

    // De acá en adelante se crearía un usuario: solo con un email que el proveedor confirma
    if (!facts.email) return deny("oauth_email_missing");
    if (!isVerifiedEmailClaim(facts.emailVerified)) return deny("oauth_email_unverified");

    // No se vincula por email: quien haya registrado antes ese email quedaría dueño de la cuenta
    if (facts.emailOwnerId) return deny("oauth_email_in_use");

    return { allowed: true };
}

/** Lo que se sabe del usuario que ya tiene el email de un alta nueva. */
export type EmailOwnerFacts = {
    id: string;
    /** Cuentas de proveedores vinculadas. */
    accounts: number;
    hasPassword: boolean;
    role: string;
    createdAt: Date;
};

/**
 * Margen antes de considerar huérfano a un usuario sin cuenta: Auth.js crea el usuario y vincula la
 * cuenta en dos escrituras seguidas, y un alta en curso no se tiene que borrar.
 */
export const ORPHAN_GRACE_MS = 60 * 1000;

/**
 * true si el dueño del email es un usuario huérfano que se puede borrar para que el alta siga: Auth.js
 * lo creó pero falló al vincularle la cuenta, así que nunca tuvo sesión ni datos. Solo con un email que
 * el proveedor confirma (no se vincula ni se reemplaza nada por un email sin verificar), sin ninguna
 * cuenta vinculada, sin contraseña, sin rol de admin y fuera del margen de un alta en curso.
 */
export function isReplaceableOrphan(facts: SignInFacts, owner: EmailOwnerFacts, now: Date): boolean {
    if (facts.accountType !== "oidc" && facts.accountType !== "oauth") return false;
    if (facts.sessionUserId || facts.accountOwnerId) return false;
    if (!facts.email || !isVerifiedEmailClaim(facts.emailVerified)) return false;
    if (!facts.emailOwnerId || facts.emailOwnerId !== owner.id) return false;
    if (owner.accounts > 0 || owner.hasPassword || owner.role === "ADMIN") return false;
    return now.getTime() - owner.createdAt.getTime() >= ORPHAN_GRACE_MS;
}

/** Página a la que se manda al usuario cuando el ingreso se rechaza. */
export const signInDenialPath = (reason: SignInDenial) => `/login/oauth-error?reason=${reason}`;
