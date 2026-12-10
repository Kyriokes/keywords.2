/**
 * Clave de una empresa para comparar nombres que cada portal escribe a su manera: "Mercado Libre S.R.L.",
 * "MercadoLibre" y el board "mercadolibre" de un ATS son la misma. La usan el tope por empresa, las empresas a
 * evitar y la detección de repetidas, para que las tres cuenten igual. Función pura.
 */

/** Formas societarias que acompañan al nombre y no distinguen a una empresa de otra. */
const LEGAL_SUFFIXES = new Set([
    "inc", "incorporated", "llc", "llp", "ltd", "ltda", "limited", "corp", "corporation", "co", "plc", "pty",
    "gmbh", "ag", "bv", "nv", "sa", "sas", "sau", "srl", "sl", "slu", "sac", "spa", "sapi", "cv",
]);

/** Solo letras y números, en minúsculas, sin acentos y sin la forma societaria del final; null si no queda nada. */
export function companyKey(name: string | null | undefined): string | null {
    if (!name) return null;
    const words = name
        .toLowerCase()
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        // "s.a." y "s.r.l." se leen como una sola palabra
        .replace(/\b(?:\p{L}\.)+\p{L}?(?!\p{L})/gu, (initials) => initials.replace(/\./g, ""))
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
    if (words.length === 0) return null;

    let end = words.length;
    while (end > 0) {
        const word = words[end - 1];
        // El "de" de "S.A. de C.V." se va con las dos formas que une
        const joinsSuffixes = word === "de" && end < words.length && end > 1 && LEGAL_SUFFIXES.has(words[end - 2]);
        if (!LEGAL_SUFFIXES.has(word) && !joinsSuffixes) break;
        end--;
    }
    // Un nombre que es todo forma societaria ("Co") se deja entero
    return words.slice(0, end || words.length).join("");
}
