/**
 * Todo el texto de un aviso pasa por acá antes de guardarse. Lo escribe un tercero y después lo leen la IA de la app y
 * el agente del usuario: se le saca lo que una persona no ve (HTML escondido, caracteres invisibles) y se marca, sin
 * tocarlo, lo que parece una orden para una IA. Es una ayuda y no un permiso: lo que no se marca sigue siendo un dato.
 *
 * Funciones puras. Las reglas salen de career-ops y prompt-guard (MIT, ver THIRD_PARTY_NOTICES.md).
 */

import { MAX_HTML_LENGTH, readableHtml, readableHtmlToText, stripNul } from "./html";
import { scanHtml } from "./hiddenHtml";
import { CHAT_MARKER, LOOK_BACK, OPENER, patternsFor, type InstructionPattern } from "./instructionPatterns";

export { stripHiddenHtml } from "./hiddenHtml";

export type GuardKind = "HIDDEN_HTML" | "INVISIBLE_CHARS" | "INSTRUCTION" | "MIXED_SCRIPT";

export interface GuardFinding {
    kind: GuardKind;
    /** Qué se encontró, dicho por KeyWords. */
    label: string;
    /** El pedazo del aviso, hasta 160 caracteres: es texto de un tercero. */
    excerpt: string;
}

export interface GuardedText {
    text: string;
    findings: GuardFinding[];
}

const MAX_EXCERPT = 160;
/** Cuánto se muestra de lo que viene antes de lo encontrado. */
const EXCERPT_LEAD = 30;

const LABELS = {
    hidden: "Texto oculto, quitado",
    hiddenInstruction: "Texto oculto dirigido a una IA, quitado",
    hiddenBlock: "Bloque de texto oculto, quitado",
    mostlyHidden: "Casi todo el aviso estaba oculto: se dejó completo",
    invisible: "Caracteres invisibles, quitados",
    mixedScript: "Palabra con letras de otro alfabeto",
} as const;

/** El texto alrededor de `at`, en un renglón, sin partir un emoji al medio. */
function excerptAt(text: string, at: number): string {
    const start = Math.max(0, at - EXCERPT_LEAD);
    return text
        .slice(start, start + MAX_EXCERPT)
        .replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

// Los caracteres que no se ven: los que Unicode manda ignorar al mostrar (ancho cero, guion opcional, controles de
// dirección, etiquetas, selectores de variación), las anotaciones y los de control que no son un espacio
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\ufff9-\ufffb\u0000-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f]/gu;
/** Las tres banderas que se escriben con etiquetas invisibles: Inglaterra, Escocia y Gales. */
const TAG_FLAG = /\u{1f3f4}(?:\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}|\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}|\u{e0067}\u{e0062}\u{e0077}\u{e006c}\u{e0073})\u{e007f}/uy;
const FLAG_LENGTH = 14;
const EMOJI = /\p{Extended_Pictographic}/u;
/** Lo que puede cerrar un emoji antes de unirse a otro: tono de piel o selector de variación. */
const EMOJI_END = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f]/u;
const TAKES_VARIATION = /[\p{Emoji}\p{Emoji_Modifier}]/u;
/** Escrituras que usan U+200C y U+200D entre letras para decidir cómo se unen. */
const JOINING_SCRIPT =
    /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}]/u;

/** El carácter que termina justo antes de `at`, entero aunque ocupe dos unidades. */
function charBefore(text: string, at: number): string {
    const low = text.charCodeAt(at - 1);
    return text.slice(low >= 0xdc00 && low <= 0xdfff ? Math.max(0, at - 2) : Math.max(0, at - 1), at);
}
const charAt = (text: string, at: number) => (at < text.length ? String.fromCodePoint(text.codePointAt(at)!) : "");

const MARK = /\p{M}/u;
/** Cuántas marcas (vocales, tildes) se saltean para llegar a la letra que las lleva. */
const MAX_MARKS = 4;

/** Si lo que termina en `at` es una letra, con sus marcas, de una escritura que usa los unidores. */
function endsInJoiningScript(text: string, at: number): boolean {
    let char = charBefore(text, at);
    for (let skipped = 0; skipped < MAX_MARKS && MARK.test(char) && !JOINING_SCRIPT.test(char); skipped++) {
        at -= char.length;
        char = charBefore(text, at);
    }
    return JOINING_SCRIPT.test(char);
}

/** Un invisible que forma parte de lo que se ve: une emojis, elige cómo se dibuja uno o une letras en persa o en hindi. */
function isMeaningful(char: string, text: string, at: number): boolean {
    const before = charBefore(text, at);
    if (char === "\ufe0f" || char === "\ufe0e") return TAKES_VARIATION.test(before);
    if (char !== "\u200d" && char !== "\u200c") return false;
    const after = charAt(text, at + 1);
    if (char === "\u200d" && EMOJI_END.test(before) && EMOJI.test(after)) return true;
    if (!endsInJoiningScript(text, at)) return false;
    // En hindi U+200D también termina una palabra: le da a la última consonante su media forma
    return JOINING_SCRIPT.test(after) || (char === "\u200d" && !/[\p{L}\p{M}]/u.test(after));
}

/**
 * Lo que no es letra latina, puntuación, viñeta o flecha, que es de lo que está hecho casi todo aviso: preguntar primero
 * por esto es diez veces más rápido que buscar los invisibles.
 */
const UNCOMMON = /[^\t-\r -~\u0085\u00a0-\u00ac\u00ae-\u034e\u2010-\u2029\u2030-\u205f\u20a0-\u2bff]/;

/** Las etiquetas de Unicode son un segundo alfabeto invisible: cada una es una letra ASCII corrida a U+E0000. */
const TAG_OFFSET = 0xe0000;
const isTagLetter = (code: number) => code >= TAG_OFFSET + 0x20 && code <= TAG_OFFSET + 0x7e;

interface Stripped {
    text: string;
    count: number;
    /** Lo que decían las etiquetas invisibles que se sacaron, en letras comunes. */
    smuggled: string;
}

function strip(text: string): Stripped {
    if (!UNCOMMON.test(text)) return { text, count: 0, smuggled: "" };
    let count = 0;
    let smuggled = "";
    let flagEnd = 0;
    const clean = text.replace(INVISIBLE, (char, at: number) => {
        if (at < flagEnd) return char;
        // La primera etiqueta de una bandera, justo después de su emoji
        if (char === "\u{e0067}" && at >= 2) {
            TAG_FLAG.lastIndex = at - 2;
            if (TAG_FLAG.test(text)) {
                flagEnd = at - 2 + FLAG_LENGTH;
                return char;
            }
        }
        if (isMeaningful(char, text, at)) return char;
        count++;
        const code = char.codePointAt(0)!;
        if (isTagLetter(code)) smuggled += String.fromCharCode(code - TAG_OFFSET);
        return "";
    });
    return { text: count ? clean : text, count, smuggled };
}

/** Saca los caracteres que no se ven; `count` es cuántos eran. */
export function stripInvisible(text: string): { text: string; count: number } {
    const clean = strip(text);
    return { text: clean.text, count: clean.count };
}

/** Un campo corto (título, empresa) sin caracteres invisibles. */
export const visibleText = (text: string): string => stripInvisible(text).text;

/** En minúsculas, sin acentos y con las letras "de fantasía" (𝐈𝐠𝐧𝐨𝐫𝐞, ＩＧＮＯＲＥ) como las comunes: así lo lee un modelo. */
function fold(text: string): string {
    const plain = /[^\u0000-\u007f]/.test(text) ? text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "") : text;
    return plain.toLowerCase();
}

/** Las palabras que abren una frase son un conjunto cerrado: se calcula una vez qué puede empezar con cada una. */
const byOpener = new Map<string, readonly InstructionPattern[]>();
function patternsAt(word: string): readonly InstructionPattern[] {
    let patterns = byOpener.get(word);
    if (!patterns) byOpener.set(word, (patterns = patternsFor(word)));
    return patterns;
}

function matchesAt(text: string, at: number, { regex, before, notBefore }: InstructionPattern): boolean {
    regex.lastIndex = at;
    if (!regex.test(text)) return false;
    const context = text.slice(Math.max(0, at - LOOK_BACK), at);
    return (!before || before.test(context)) && !notBefore?.test(context);
}

/** El original alrededor de lo que se encontró en el texto simplificado, que puede medir distinto pero tiene los mismos renglones. */
function excerptFromFolded(text: string, folded: string, at: number): string {
    if (folded.length === text.length) return excerptAt(text, at);
    const line = folded.slice(0, at).split("\n").length - 1;
    const column = at - (folded.lastIndexOf("\n", at - 1) + 1);
    const original = text.split("\n")[line] ?? "";
    return excerptAt(original, Math.min(column, Math.max(0, original.length - MAX_EXCERPT + EXCERPT_LEAD)));
}

/** Las frases del texto que parecen una orden para una IA: una por cada cosa que piden. No cambia el texto. */
export function findInstructions(text: string): GuardFinding[] {
    const folded = fold(text);
    /** Dónde está la primera de cada tipo. */
    const found = new Map<string, number>();
    const marker = /[<[]/.test(folded) ? folded.search(CHAT_MARKER.regex) : -1;
    if (marker >= 0) found.set(CHAT_MARKER.label, marker);
    for (const { 0: word, index } of folded.matchAll(OPENER)) {
        for (const pattern of patternsAt(word)) {
            if (!found.has(pattern.label) && matchesAt(folded, index, pattern)) found.set(pattern.label, index);
        }
    }
    return Array.from(found, ([label, at]) => ({ kind: "INSTRUCTION" as const, label, excerpt: excerptFromFolded(text, folded, at) }));
}

const OTHER_ALPHABET = /[\u0370-\u03ff\u0400-\u052f]/;
/** Letras griegas y cirílicas que se dibujan igual que una latina. β, µ, π o Ω no están: son símbolos de uso normal. */
const LOOKALIKES = "ΑΒΕΖΗΙΚΜΝΟΡΤΥΧοαινρυϲϳАВЕЅІЈКМНОРСТУХҮԌԚԜасеѕіјорухһԁԛԝӏ";
/** Una palabra con letras de otro alfabeto; el tope de largo mantiene el costo lineal. */
const WORD_WITH_OTHERS = /[A-Za-z\u00c0-\u024f\u0370-\u03ff\u0400-\u052f]{3,60}/g;

/**
 * Una palabra latina con alguna letra griega o cirílica igual a la vista ("Dеveloper"): se usa para que un filtro no la
 * reconozca. Si tiene otras letras de ese alfabeto son dos idiomas pegados ("SQLзапрос"), no un disfraz.
 */
function findMixedScript(text: string): GuardFinding[] {
    if (!OTHER_ALPHABET.test(text)) return [];
    for (const match of text.matchAll(WORD_WITH_OTHERS)) {
        // "TNFα", "IFNα": una alfa al final es parte del nombre
        const word = match[0].replace(/α$/, "");
        const others = Array.from(word).filter((char) => OTHER_ALPHABET.test(char));
        if (others.length === 0 || word.length - others.length < 2 || !others.every((char) => LOOKALIKES.includes(char))) continue;
        return [{ kind: "MIXED_SCRIPT", label: LABELS.mixedScript, excerpt: excerptAt(text, match.index) }];
    }
    return [];
}

/** Lo que hay que avisar de un texto ya limpio. */
const findInVisible = (text: string): GuardFinding[] => [...findInstructions(text), ...findMixedScript(text)];

export type PostingFormat = "html" | "text";

/** Una parte de un aviso que llega en varias: su encabezado, que es texto, y su contenido. */
export interface PostingSection {
    heading?: string | null;
    raw: string;
    format: PostingFormat;
}

/** Desde este largo lo escondido puede ser parte del aviso, plegada: si se quita, se dice. */
const HIDDEN_BLOCK = 200;
/** Lo escondido era el aviso: hay más que a la vista, o a la vista no queda nada. */
const wasMostlyHidden = (visible: number, hidden: number) => (visible === 0 ? hidden > 0 : hidden >= HIDDEN_BLOCK && hidden > visible);

/** La orden escrita con etiquetas invisibles, si la hay. */
const findSmuggled = (smuggled: string): GuardFinding[] =>
    findInstructions(smuggled)
        .slice(0, 1)
        .map(({ excerpt }) => ({ kind: "HIDDEN_HTML", label: LABELS.hiddenInstruction, excerpt }));

/**
 * Limpia un aviso que llega en partes y las une con un renglón en blanco. Hay páginas que dejan todo adentro de un
 * contenedor plegado: si lo oculto es más largo que lo que queda a la vista, el aviso se deja completo. Perder parte
 * de un aviso real es peor que dejar pasar un ataque.
 */
export function guardSections(sections: PostingSection[]): GuardedText {
    const parts = sections.map(({ heading, raw, format }) => {
        if (format === "text") return { heading, html: null, visible: stripNul(raw.slice(0, MAX_HTML_LENGTH)), hidden: "", dropped: "" };
        const html = readableHtml(raw);
        const scan = scanHtml(html);
        return {
            heading,
            html,
            visible: readableHtmlToText(scan.html),
            hidden: readableHtmlToText(scan.hidden.join(" ")),
            dropped: readableHtmlToText(scan.dropped.join(" ")),
        };
    });
    const all = (key: "hidden" | "dropped") => strip(parts.map((part) => part[key]).filter(Boolean).join(" "));
    const hiddenParts = all("hidden");
    const dropped = all("dropped");
    const hidden = hiddenParts.text.trim();
    const visibleLength = parts.reduce((sum, part) => sum + visibleText(part.visible).trim().length, 0);
    const keepsHidden = wasMostlyHidden(visibleLength, hidden.length);

    const joined = parts
        .map(({ heading, html, visible }) => ({
            heading,
            text: keepsHidden && html !== null ? readableHtmlToText(scanHtml(html, { keepHidden: true }).html) : visible,
        }))
        .filter(({ text }) => text)
        .map(({ heading, text }) => (heading ? `${heading}\n${text}` : text))
        .join("\n\n");
    const { text, count, smuggled } = strip(joined);

    const findings: GuardFinding[] = [];
    const removed = [keepsHidden ? "" : hidden, dropped.text.trim()].filter(Boolean).join(" ");
    const [hiddenInstruction] = findInstructions(removed);
    const isBlock = !keepsHidden && hidden.length >= HIDDEN_BLOCK;
    if (hiddenInstruction) findings.push({ kind: "HIDDEN_HTML", label: LABELS.hiddenInstruction, excerpt: hiddenInstruction.excerpt });
    else findings.push(...findSmuggled([smuggled, keepsHidden ? "" : hiddenParts.smuggled, dropped.smuggled].join("\n")));
    if (isBlock) findings.push({ kind: "HIDDEN_HTML", label: LABELS.hiddenBlock, excerpt: excerptAt(hidden, 0) });
    else if (removed && !hiddenInstruction) findings.push({ kind: "HIDDEN_HTML", label: LABELS.hidden, excerpt: excerptAt(removed, 0) });
    if (keepsHidden) findings.push({ kind: "HIDDEN_HTML", label: LABELS.mostlyHidden, excerpt: excerptAt(hidden, 0) });
    if (count) findings.push({ kind: "INVISIBLE_CHARS", label: LABELS.invisible, excerpt: excerptAt(text, joined.search(INVISIBLE)) });
    return { text, findings: [...findings, ...findInVisible(text)] };
}

/** Limpia el texto de un aviso y dice qué se encontró. En "text" el texto queda igual, salvo los caracteres invisibles. */
export const guardPosting = (raw: string, format: PostingFormat): GuardedText => guardSections([{ raw, format }]);

/** Lo que hay que avisar de un texto como llegó, sin limpiar. */
function findInRaw(raw: string): GuardFinding[] {
    const { text, smuggled } = strip(raw);
    return [...findSmuggled(smuggled), ...findInVisible(text)];
}

/**
 * La tarjeta de un portal que se lee antes que el aviso y guarda sus campos ya limpios: de una orden escrita con
 * etiquetas invisibles no quedaría rastro. `raw` es la tarjeta como llegó, en texto.
 */
export const guardCard = (raw: string): GuardFinding[] => findSmuggled(strip(raw).smuggled);

/** El aviso, con lo que se encontró en su tarjeta. */
export const withCardFindings = (description: GuardedText, { findings = [] }: { findings?: GuardFinding[] }): GuardedText => ({
    ...description,
    findings: [...description.findings, ...findings],
});

/** Lo que hay que avisar de un campo corto, sin limpiar: el título o la empresa. */
export const guardField = (raw: string | null): GuardFinding[] => (raw ? findInRaw(raw) : []);

/** Lo que dice la nota de cada cosa que frena. Es también lo que se busca en la nota de una oferta guardada. */
const WARNINGS = {
    instruction: "trae texto dirigido a una IA",
    hiddenInstruction: "traía escondido texto dirigido a una IA",
    mixedScript: "mezcla letras de otro alfabeto",
} as const;

/**
 * Las advertencias que frenan la aprobación automática, sin citar el aviso. Un ícono escondido o un guion opcional se
 * limpian y nada más: los tienen muchos avisos sanos.
 */
export function guardWarnings(findings: readonly GuardFinding[]): string[] {
    const has = (kind: GuardKind, label?: string) => findings.some((finding) => finding.kind === kind && (!label || finding.label === label));
    return [
        has("INSTRUCTION") && WARNINGS.instruction,
        has("HIDDEN_HTML", LABELS.hiddenInstruction) && WARNINGS.hiddenInstruction,
        has("MIXED_SCRIPT") && WARNINGS.mixedScript,
    ].filter((warning) => warning !== false);
}

/** Lo que se anota en la oferta sin frenar nada. */
export function guardNotes(findings: readonly GuardFinding[]): string[] {
    const has = (label: string) => findings.some((finding) => finding.label === label);
    if (has(LABELS.mostlyHidden)) return ["el portal tenía oculto casi todo el aviso"];
    return has(LABELS.hiddenBlock) ? ["se quitó un bloque de texto que el portal tenía oculto"] : [];
}

/** Un aviso sobre el texto de una oferta, sin el pedazo: solo palabras de KeyWords. */
export type PostingWarning = Pick<GuardFinding, "kind" | "label">;

/**
 * Lo mismo, sobre una oferta guardada. Se calcula al leerla: así vale también para las que entraron antes de este
 * filtro, que pueden tener caracteres invisibles.
 */
export function postingWarnings(offer: { jobTitle: string; company: string | null; jobDescription: string }): PostingWarning[] {
    return findInRaw([offer.jobTitle, offer.company ?? "", offer.jobDescription].join("\n")).map(({ kind, label }) => ({ kind, label }));
}

/** Lo que cuenta cada advertencia que la búsqueda deja en la nota. */
const NOTED: Record<string, PostingWarning> = {
    [WARNINGS.instruction]: { kind: "INSTRUCTION", label: "Texto dirigido a una IA" },
    [WARNINGS.hiddenInstruction]: { kind: "HIDDEN_HTML", label: LABELS.hiddenInstruction },
    [WARNINGS.mixedScript]: { kind: "MIXED_SCRIPT", label: LABELS.mixedScript },
};

/**
 * Todo lo que hay que avisar de una oferta guardada: lo de su texto y lo que quedó en la nota, que es el único rastro
 * de lo que se le quitó. Es lo que miran la tarjeta, la aprobación en grupo y el agente.
 */
export function offerWarnings(offer: Parameters<typeof postingWarnings>[0] & { notes: string | null }): PostingWarning[] {
    const warnings = postingWarnings(offer);
    for (const part of (offer.notes ?? "").split(/ · |\n/)) {
        const noted = Object.hasOwn(NOTED, part) ? NOTED[part] : undefined;
        if (noted && !warnings.some(({ kind }) => kind === noted.kind)) warnings.push(noted);
    }
    return warnings;
}
