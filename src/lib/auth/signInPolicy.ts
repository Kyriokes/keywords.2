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

/** Página a la que se manda al usuario cuando el ingreso se rechaza. */
export const signInDenialPath = (reason: SignInDenial) => `/login/oauth-error?reason=${reason}`;
