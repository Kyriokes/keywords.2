// Núcleo del diccionario de keywords: funciones puras, sin imports, para poder usarlas
// igual desde el servidor, los tests y los scripts de `prisma/dictionary`.

/** Cantidad máxima de palabras que puede tener un alias para detectarse en texto libre. */
export const MAX_ALIAS_WORDS = 5;

export function normalizeTechnicalText(input: string): string {
    let text = input.normalize('NFKC');
    text = text.normalize('NFD').replace(/\p{M}+/gu, '');
    text = text.toLowerCase();
    text = text.replace(/[^\p{L}\p{N}\s+.#-]/gu, ' ');
    text = text.replace(/\s+/g, ' ').trim();
    return text;
}

export function tokenize(text: string): string[] {
    const tokens: string[] = [];
    for (const match of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}+.#-]*/gu)) {
        const token = match[0] || '';
        if (!token) {
            continue;
        }
        tokens.push(token);
    }
    return tokens;
}

const LEADING_JUNK = new Set([...'"\'`([{<']);
const TRAILING_JUNK = new Set([...'"\'`)]}>.,;:!?-']);
const isSpace = (char: string) => /\s/.test(char);

/**
 * Quita la puntuación de apertura y de cierre de un token. Se recorre a mano y no con una regex
 * anclada al final: `/[...]+$/` es cuadrática con un token largo de puntos ("a.....b") y un CV
 * armado así bloqueaba el proceso varios segundos.
 */
export function cleanToken(token: string): string {
    let start = 0;
    let end = token.length;
    while (start < end && (LEADING_JUNK.has(token[start]) || isSpace(token[start]))) start++;
    while (end > start && (TRAILING_JUNK.has(token[end - 1]) || isSpace(token[end - 1]))) end--;
    return token.slice(start, end);
}

export interface TextToken {
    /** Token tal como está escrito (sin puntuación de cierre). */
    raw: string;
    /** Parte de la clave de comparación: minúsculas, sin acentos, sin puntos ni guiones internos. */
    key: string;
    /** true si entre el token anterior y este hay puntuación que corta una frase. */
    breakBefore: boolean;
    /**
     * true si el token no es una palabra suelta sino parte de otra cosa: una sigla unida con "&"
     * ("R&D") o la inicial de un nombre ("Juan C. Pérez"). Los alias exactos cortos no lo toman.
     */
    embedded?: boolean;
}

// Puntuación que separa ítems o frases: un alias de varias palabras nunca la atraviesa.
// La barra y el salto de línea no cortan ("CI/CD", o una frase partida por el ancho del PDF).
const PHRASE_BREAK = /[,;:|•·()[\]{}!?¿¡"“”]/u;

function stripDiacritics(value: string): string {
    return value.normalize('NFD').replace(/\p{M}+/gu, '');
}

const SINGLE_LETTER = /^\p{L}$/u;
const SINGLE_UPPERCASE_LETTER = /^\p{Lu}$/u;
const STARTS_UPPERCASE = /^\p{Lu}/u;
// Espacios dentro de un mismo renglón: un nombre con su inicial no se parte en dos líneas
const SAME_LINE_SPACE = /^[^\S\r\n]+$/;

/**
 * Marca los tokens unidos por un "&". Pegado ("R&D", "P&C") es una sigla, salvo que del otro lado
 * haya una palabra y no una letra suelta ("C&C++" son dos lenguajes); con espacios, solo si del
 * otro lado hay una letra suelta ("R & D"): "C & C++" también son dos lenguajes.
 */
function markAmpersand(before: TextToken | undefined, gap: string, after: TextToken | undefined) {
    if (!gap.includes('&')) return;

    // "&" solo entre dos tokens (pegado o con espacios): sigla si del otro lado hay una letra suelta,
    // o nada ("área R&" al final). Con otra puntuación al lado ("R&, D") se marca como antes.
    const alone = gap.trim() === '&';
    const glued = gap === '&';
    const isLetter = (token: TextToken | undefined) => !!token && SINGLE_LETTER.test(token.raw);
    const marks = (side: boolean, other: TextToken | undefined) =>
        alone ? isLetter(other) || (glued && !other) : side;
    if (before && marks(gap.startsWith('&'), after)) before.embedded = true;
    if (after && marks(gap.endsWith('&'), before)) after.embedded = true;
}

/**
 * Palabras que en un texto técnico van antes del lenguaje C o R y no son un nombre de pila:
 * "Embedded C. Familiarity", "Advanced R. Knowledge", "Programador C. Junior".
 */
const LANGUAGE_CONTEXT = new Set([
    'embedded', 'ansi', 'iso', 'advanced', 'basic', 'modern', 'native', 'standard', 'programming',
    'language', 'lenguaje', 'programacion', 'programador', 'programadora', 'programmer', 'developer',
    'desarrollador', 'desarrolladora', 'java', 'python', 'sql', 'objective', 'base', 'avanzado',
    'basico', 'embebido',
]);

/**
 * Parte un texto en tokens conservando la escritura original de cada uno.
 * ".NET" se trata aparte: el tokenizador descarta el punto inicial y quedaría como la palabra "net".
 */
export function tokenizeText(text: string): TextToken[] {
    const source = text
        .normalize('NFKC')
        .replace(/(^|[^\p{L}\p{N}.])\.net(?![\p{L}\p{N}])/giu, '$1dotnet');

    const tokens: TextToken[] = [];
    let previousEnd = 0;
    let previousEndedSentence = false;
    // Letra suelta con punto, escrita después de una palabra capitalizada ("Juan C."): si lo que
    // sigue también está capitalizado es la inicial de un nombre, no una palabra
    let possibleInitial: TextToken | null = null;

    for (const match of source.matchAll(/[\p{L}\p{N}][\p{L}\p{N}+.#-]*/gu)) {
        const start = match.index ?? 0;
        const raw = cleanToken(match[0]);
        const gap = source.slice(previousEnd, start);
        previousEnd = start + match[0].length;

        if (!raw) {
            continue;
        }

        const key = stripDiacritics(raw).toLowerCase().replace(/[.-]/g, '');
        if (!key) {
            continue;
        }

        const before: TextToken | undefined = tokens[tokens.length - 1];
        const token: TextToken = {
            raw,
            key,
            breakBefore: tokens.length > 0 && (previousEndedSentence || PHRASE_BREAK.test(gap)),
        };
        markAmpersand(before, gap, token);

        const afterSpace = SAME_LINE_SPACE.test(gap);
        if (possibleInitial && afterSpace && STARTS_UPPERCASE.test(raw)) {
            possibleInitial.embedded = true;
        }
        possibleInitial =
            before && afterSpace && SINGLE_UPPERCASE_LETTER.test(raw) && match[0] === `${raw}.` &&
            STARTS_UPPERCASE.test(before.raw) &&
            !LANGUAGE_CONTEXT.has(before.key) &&
            // La palabra anterior no cierra una oración, salvo que sea otra inicial ("J. C. Pérez")
            (!previousEndedSentence || SINGLE_LETTER.test(before.raw))
                ? token
                : null;

        tokens.push(token);
        // Un token escrito con punto final ("Java.") cierra la oración
        previousEndedSentence = match[0].endsWith('.');
    }
    markAmpersand(tokens[tokens.length - 1], source.slice(previousEnd), undefined);

    return tokens;
}

/**
 * Clave de comparación de un término: insensible a mayúsculas, acentos y separadores.
 * "Node.js", "NodeJS" y "node js" dan "nodejs"; "Front-End" y "front end" dan "frontend".
 */
export function aliasKey(term: string): string {
    return tokenizeText(term).map((token) => token.key).join('');
}

/**
 * Un término solo con letras, números, espacios y los símbolos de los nombres técnicos (+ . # - /).
 * Lo demás (emoji, paréntesis, comillas) se cambia por un espacio en vez de borrarse: las palabras
 * quedan separadas igual que antes y la clave de alias del término no cambia.
 */
export function plainTerm(term: string): string {
    return term
        .normalize('NFKC')
        .replace(/[^\p{L}\p{N}\s+.#/-]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * La escritura que se puede exigir como exacta para un nombre: el nombre mismo si en un texto
 * queda como una sola palabra escrita así; null si no (varias palabras, o ".NET", que se lee aparte).
 */
export function exactSpelling(name: string): string | null {
    const trimmed = name.trim();
    const tokens = tokenizeText(trimmed);
    return tokens.length === 1 && tokens[0].raw === trimmed ? trimmed : null;
}

export interface AliasEntry {
    keywordId: string;
    /**
     * Para alias que también son palabras comunes ("Go", "R", "Swift"): en texto libre
     * solo coincide si el token está escrito exactamente así.
     */
    exactText?: string | null;
}

export type AliasIndex = Map<string, AliasEntry>;

/** Largo hasta el que un alias exacto ("C", "R", "Go") se confunde con una inicial o con una sigla. */
const SHORT_EXACT_ALIAS = 2;

/** true si el token no sirve para un alias exacto corto porque es parte de otra cosa (ver `embedded`). */
function isEmbeddedShort(token: TextToken): boolean {
    return token.embedded === true && token.raw.length <= SHORT_EXACT_ALIAS;
}

/** true si el token es el alias exacto: la misma escritura y, si es corto, como palabra suelta. */
export function matchesExactAlias(token: TextToken, exactText: string): boolean {
    return token.raw === exactText && !isEmbeddedShort(token);
}

export interface Mention {
    keywordId: string;
    /** Posición del primer token de la coincidencia. */
    start: number;
    /** Cantidad de tokens que abarca. */
    size: number;
}

/**
 * Coincidencias del diccionario en una secuencia de tokens. Recorre de izquierda a derecha
 * y en cada posición se queda con el alias más largo, sin solapar.
 */
export function findMentions(tokens: TextToken[], index: AliasIndex): Mention[] {
    const mentions: Mention[] = [];

    let position = 0;
    while (position < tokens.length) {
        let consumed = 0;

        for (let size = Math.min(MAX_ALIAS_WORDS, tokens.length - position); size >= 1; size--) {
            const span = tokens.slice(position, position + size);
            if (span.slice(1).some((token) => token.breakBefore)) {
                continue;
            }

            const entry = index.get(span.map((token) => token.key).join(''));
            if (!entry) {
                continue;
            }
            if (entry.exactText && (size > 1 || !matchesExactAlias(span[0], entry.exactText))) {
                continue;
            }

            mentions.push({ keywordId: entry.keywordId, start: position, size });
            consumed = size;
            break;
        }

        position += consumed || 1;
    }

    return mentions;
}

/** Keywords del diccionario mencionadas en un texto, con la cantidad de menciones de cada una. */
export function matchText(text: string, index: AliasIndex): Map<string, number> {
    const counts = new Map<string, number>();
    for (const mention of findMentions(tokenizeText(text), index)) {
        counts.set(mention.keywordId, (counts.get(mention.keywordId) ?? 0) + 1);
    }
    return counts;
}

export interface TextIndex {
    /** Claves de todas las frases de hasta MAX_ALIAS_WORDS palabras del texto. */
    keys: Set<string>;
    /**
     * Tokens tal como están escritos, para los alias que exigen capitalización exacta.
     * No incluye las letras sueltas que son una inicial o parte de una sigla con "&".
     */
    rawTokens: Set<string>;
}

/** Prepara un texto para preguntar muchas veces si menciona un término (ver `textMentions`). */
export function buildTextIndex(text: string): TextIndex {
    const tokens = tokenizeText(text);
    const keys = new Set<string>();
    const rawTokens = new Set<string>();

    for (let position = 0; position < tokens.length; position++) {
        if (!isEmbeddedShort(tokens[position])) {
            rawTokens.add(tokens[position].raw);
        }

        let key = '';
        for (let size = 1; size <= MAX_ALIAS_WORDS && position + size <= tokens.length; size++) {
            const token = tokens[position + size - 1];
            if (size > 1 && token.breakBefore) {
                break;
            }
            key += token.key;
            keys.add(key);
        }
    }

    return { keys, rawTokens };
}

/** true si el texto indexado menciona el alias (como frase contigua, no como palabras sueltas). */
export function textMentions(textIndex: TextIndex, alias: { aliasText: string; exactText?: string | null }): boolean {
    if (alias.exactText) {
        return textIndex.rawTokens.has(alias.exactText);
    }
    return alias.aliasText.length > 0 && textIndex.keys.has(alias.aliasText);
}
