// HTML a texto plano, para las descripciones que los portales mandan con formato.

const ENTITIES: Record<string, string> = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    iquest: "¿", iexcl: "¡", laquo: "«", raquo: "»", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
    ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "·", ordm: "º", ordf: "ª", deg: "°", euro: "€",
    times: "×", divide: "÷", plusmn: "±", minus: "−", le: "≤", ge: "≥", ne: "≠", rarr: "→", larr: "←",
    copy: "©", reg: "®", trade: "™", sect: "§", para: "¶", pound: "£", yen: "¥", cent: "¢", micro: "µ",
    frac12: "½", frac14: "¼", frac34: "¾", sup1: "¹", sup2: "²", sup3: "³", szlig: "ß",
    // Solo marca dónde se puede cortar la palabra: con él adentro no se la reconoce
    shy: "",
};
/** Las letras con acento van con su letra adelante ("eacute", "Ntilde"): se arman con el acento suelto. */
const ACCENTS: Record<string, string> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", tilde: "\u0303", uml: "\u0308", cedil: "\u0327", ring: "\u030a" };
const ACCENTED = /^([a-z])(acute|grave|circ|tilde|uml|cedil|ring)$/i;

function namedEntity(name: string): string | undefined {
    const known = name.toLowerCase();
    if (Object.hasOwn(ENTITIES, known)) return ENTITIES[known];
    const [, letter, accent] = name.match(ACCENTED) ?? [];
    const composed = letter && (letter + ACCENTS[accent.toLowerCase()]).normalize("NFC");
    // Una combinación que no existe ("qacute") no se junta en una sola letra
    return composed?.length === 1 ? composed : undefined;
}

/** Un código que se puede escribir como carácter: no el nulo (la base no lo guarda) ni mitades de par sustituto. */
const isPrintableCodePoint = (value: number) =>
    Number.isInteger(value) && value > 0 && value <= 0x10ffff && (value < 0xd800 || value > 0xdfff);

export function decodeEntities(text: string): string {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+[1-4]*);/gi, (match, code: string) => {
        if (code[0] === "#") {
            const value = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
            if (value === 0) return "";
            // Fuera de rango, String.fromCodePoint tira un error que cortaba la lectura de todo el portal
            return isPrintableCodePoint(value) ? String.fromCodePoint(value) : match;
        }
        return namedEntity(code) ?? match;
    });
}

/** Saca los caracteres nulos: PostgreSQL no los acepta en un texto y la oferta no se podría guardar. */
export const stripNul = (text: string) => text.replace(/\u0000/g, "");

/**
 * Tope de lo que se convierte de un HTML. El texto lo escribe quien publica la oferta: sin tope, un aviso
 * enorme frenaba la búsqueda de todos. Un aviso real ocupa unos pocos KB y de la descripción se guardan 40.000 caracteres.
 */
export const MAX_HTML_LENGTH = 500_000;

/**
 * Saca los bloques <script>…</script> y <style>…</style>, como /<(script|style)[\s\S]*?<\/\1>/gi pero en tiempo
 * lineal: el cierre de cada tipo se busca siempre hacia adelante y, si ya no queda ninguno, no se vuelve a buscar.
 * La regex recorría el resto del texto por cada "<script" sin cierre.
 */
function stripScriptAndStyle(text: string): string {
    const opener = /<(script|style)/gi;
    const closers = { script: /<\/script>/gi, style: /<\/style>/gi };
    // Dónde empieza el próximo cierre de cada tipo: -1 si todavía no se buscó, null si no queda ninguno
    const nextClose: Record<"script" | "style", number | null> = { script: -1, style: -1 };
    let out = "";
    let position = 0;
    for (let match = opener.exec(text); match; match = opener.exec(text)) {
        const name = match[1].toLowerCase() as "script" | "style";
        const from = opener.lastIndex;
        let close = nextClose[name];
        if (close !== null && close < from) {
            closers[name].lastIndex = from;
            close = closers[name].exec(text)?.index ?? null;
            nextClose[name] = close;
        }
        if (close === null) continue;
        out += text.slice(position, match.index);
        position = close + name.length + 3;
        opener.lastIndex = position;
    }
    return out + text.slice(position);
}

/**
 * Reemplaza cada tag que empieza con `opener` y sigue hasta el próximo ">", como `opener[^>]*>` pero en tiempo
 * lineal: si no queda ningún ">", se termina (la regex volvía a recorrer el resto por cada "<").
 * `minInner` es cuántos caracteres tiene que haber antes del ">".
 */
function replaceTags(text: string, opener: RegExp, minInner: number, replacement: string): string {
    let out = "";
    let position = 0;
    for (let match = opener.exec(text); match; match = opener.exec(text)) {
        const end = text.indexOf(">", opener.lastIndex);
        if (end < 0) break;
        if (end - opener.lastIndex < minInner) continue;
        out += text.slice(position, match.index) + replacement;
        position = end + 1;
        opener.lastIndex = position;
    }
    return out + text.slice(position);
}

const REAL_TAG = /<\/?[a-z]/i;
/** Un documento con todos los tags escapados: empieza con uno, cierra alguno o corta renglones. Un tag nombrado al pasar no alcanza. */
const ESCAPED_DOCUMENT = /^\s*&lt;[a-z]|&lt;\/[a-z]|&lt;(?:p|br|li)\b/i;

/**
 * El HTML como lo lee el navegador: con tope de largo, sin caracteres nulos y, si vino con los tags escapados
 * (Greenhouse manda &lt;p&gt;), decodificado. Con tags de verdad, los escapados son texto a la vista ("&lt;template&gt;
 * de Vue") y se quedan así. Todo lo que mire tags o estilos tiene que partir de acá.
 */
export function readableHtml(rawHtml: string): string {
    // El tope va antes que cualquier otra cosa: todo lo que sigue recorre el texto entero
    const html = stripNul(rawHtml.length > MAX_HTML_LENGTH ? rawHtml.slice(0, MAX_HTML_LENGTH) : rawHtml);
    return !REAL_TAG.test(html) && ESCAPED_DOCUMENT.test(html) ? decodeEntities(html) : html;
}

/** Lo que devuelve readableHtml, a texto plano: conserva los saltos de párrafo y las viñetas. */
export function readableHtmlToText(source: string): string {
    const withBullets = replaceTags(stripScriptAndStyle(source), /<li/gi, 0, "\n• ");
    return decodeEntities(replaceTags(withBullets.replace(/<\/(p|div|h[1-6]|ul|ol)>|<br\s*\/?>/gi, "\n"), /</g, 1, ""))
        .replace(/[ \t]+/g, " ")
        .replace(/\n\s*\n\s*/g, "\n\n")
        .trim();
}

/**
 * HTML a texto plano conservando los saltos de párrafo y las viñetas. No mira qué se ve y qué no: la descripción de
 * una oferta pasa por guardPosting (./postingGuard.ts).
 */
export const htmlToText = (rawHtml: string): string => readableHtmlToText(readableHtml(rawHtml));
