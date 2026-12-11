/**
 * Clave de una empresa para comparar nombres que cada portal escribe a su manera: "Mercado Libre S.R.L.",
 * "MercadoLibre" y el board "mercadolibre" de un ATS son la misma. La usan el tope por empresa, las empresas a
 * evitar y la detección de repetidas, para que las tres cuenten igual. Función pura.
 */

/** Formas societarias que acompañan al nombre y no distinguen a una empresa de otra. */
const LEGAL_SUFFIXES = new Set([
    "inc", "incorporated", "llc", "llp", "ltd", "ltda", "limited", "corp", "corporation", "co", "plc", "pty",
    "gmbh", "ag", "bv", "nv", "sa", "sas", "sau", "srl", "sl", "slu", "sac", "sapi", "cv",
]);
/** Formas de varias palabras que se quitan juntas, como una sola. */
const COMPOUND_SUFFIXES = [["sa", "de", "cv"], ["sapi", "de", "cv"], ["pty", "ltd"]];
/** "S.p.A.": con puntos es la forma societaria italiana; "Spa" suelto es parte del nombre ("Day Spa"). */
const DOTTED_SPA = /(?:^|[^\p{L}])s\s?\.\s?p\s?\.\s?a\.?\s*$/iu;

/**
 * Solo letras y números, en minúsculas, sin acentos y sin la forma societaria del final (una sola: lo de antes es
 * parte del nombre). Un nombre sin letras ni números se compara tal como está; null solo si está vacío.
 */
export function companyKey(name: string | null | undefined): string | null {
    const trimmed = name?.trim().toLowerCase();
    if (!trimmed) return null;
    const words = trimmed
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        // "s.a." y "s.r.l." se leen como una sola palabra
        .replace(/\b(?:\p{L}\.)+\p{L}?(?!\p{L})/gu, (initials) => initials.replace(/\./g, ""))
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
    if (words.length === 0) return trimmed;

    const suffixLength = (): number => {
        for (const compound of COMPOUND_SUFFIXES) {
            if (compound.length <= words.length && compound.every((word, i) => words[words.length - compound.length + i] === word)) {
                return compound.length;
            }
        }
        const last = words[words.length - 1];
        if (LEGAL_SUFFIXES.has(last) || (last === "spa" && DOTTED_SPA.test(trimmed))) return 1;
        return 0;
    };
    const end = words.length - suffixLength();
    // Un nombre que es todo forma societaria ("Co") se deja entero
    return words.slice(0, end || words.length).join("");
}
