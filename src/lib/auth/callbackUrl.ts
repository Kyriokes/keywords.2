import { DEFAULT_LOGIN_REDIRECT, isUnder } from "@/routes.config";

/** Un parámetro de la URL puede venir repetido: se usa el primero. */
export const firstParam = (value: string | string[] | undefined): string | undefined =>
    Array.isArray(value) ? value[0] : value;

// Origen inventado para resolver la ruta: si el resultado cae en otro, el destino no era propio
const BASE = "http://interno.invalid";
// Barras invertidas y caracteres de control: el navegador los convierte o los quita y "/\host" termina en otra web
const UNSAFE_CHARS = /[\\\u0000-\u001f\u007f]/;

/**
 * Destino después de iniciar sesión. Solo se acepta una ruta de este sitio ("/algo");
 * cualquier otra cosa (otra web, "//host", el login, una API) lleva al panel.
 */
export function safeCallbackUrl(raw: string | string[] | undefined): string {
    const value = firstParam(raw);
    if (!value || !value.startsWith("/") || UNSAFE_CHARS.test(value)) return DEFAULT_LOGIN_REDIRECT;

    let url: URL;
    try {
        url = new URL(value, BASE);
    } catch {
        return DEFAULT_LOGIN_REDIRECT;
    }
    // Se revisa la ruta ya resuelta: "/x/..//host" recién acá queda como "//host"
    if (url.origin !== BASE || url.pathname.startsWith("//")) return DEFAULT_LOGIN_REDIRECT;
    // Volver al login o caer en una API después de entrar no lleva a ningún lado
    if (isUnder(url.pathname, "/login") || isUnder(url.pathname, "/api")) return DEFAULT_LOGIN_REDIRECT;

    return `${url.pathname}${url.search}${url.hash}`;
}
