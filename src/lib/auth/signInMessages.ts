import type { SignInDenial } from "./signInPolicy";

export type SignInMessage = { title: string; description: string };

const GENERIC: SignInMessage = {
    title: "No pudimos iniciar sesión",
    description: "Hubo un problema al entrar con tu cuenta. Probá de nuevo en unos minutos.",
};

const EMAIL_IN_USE: SignInMessage = {
    title: "Ya existe una cuenta con ese email",
    description:
        "Ese email ya está registrado con otro método de ingreso y no vinculamos cuentas solas. Entrá con el mismo método que usaste la primera vez.",
};

// Rechazos propios del ingreso (llegan en ?reason=)
const DENIALS: Record<SignInDenial, SignInMessage> = {
    oauth_unsupported: GENERIC,
    oauth_session_active: {
        title: "Ya hay una sesión abierta",
        description:
            "En este navegador hay una sesión abierta con otra cuenta. Cerrá esa sesión y volvé a entrar con la cuenta que querés usar.",
    },
    oauth_email_missing: {
        title: "Tu cuenta no informó un email",
        description:
            "Necesitamos el email de la cuenta con la que entrás. Revisá los permisos que le diste a KeyWords en esa cuenta y probá de nuevo.",
    },
    oauth_email_unverified: {
        title: "Tu email no está verificado",
        description:
            "Solo creamos una cuenta cuando el proveedor confirma que el email es tuyo. Verificalo en esa cuenta y volvé a intentar.",
    },
    oauth_email_in_use: EMAIL_IN_USE,
};

// Un Map y no un objeto: el código viene de la URL y "constructor" no tiene que encontrar nada
const MESSAGES = new Map<string, SignInMessage>([
    ...Object.entries(DENIALS),
    // Códigos que Auth.js manda al login en ?error=
    ["OAuthAccountNotLinked", EMAIL_IN_USE],
    [
        "OAuthCallbackError",
        {
            title: "No se completó el ingreso",
            description: "El ingreso se canceló o venció antes de terminar. Probá de nuevo.",
        },
    ],
    [
        "AccessDenied",
        {
            title: "No pudimos darte acceso",
            description: "No pudimos darte acceso con esa cuenta. Probá de nuevo o entrá con otra cuenta.",
        },
    ],
    [
        "MissingCSRF",
        {
            title: "La página estuvo abierta mucho tiempo",
            description: "Por seguridad hay que empezar de nuevo. Probá entrar otra vez.",
        },
    ],
]);

/** Texto para un motivo o código de error del ingreso. Lo desconocido cae en uno general. */
export const signInErrorMessage = (code: string | undefined): SignInMessage => MESSAGES.get(code ?? "") ?? GENERIC;
