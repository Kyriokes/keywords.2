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

/** Un invisible que forma parte de lo que se ve: une emojis, elige cómo se dibuja uno o une letras en persa o en hindi. */
function isMeaningful(char: string, text: string, at: number): boolean {
    const before = charBefore(text, at);
    if (char === "\ufe0f" || char === "\ufe0e") return TAKES_VARIATION.test(before);
    if (char !== "\u200d" && char !== "\u200c") return false;
    const after = charAt(text, at + 1);
    return (char === "\u200d" && EMOJI_END.test(before) && EMOJI.test(after)) || (JOINING_SCRIPT.test(before) && JOINING_SCRIPT.test(after));
}

/**
 * Lo que no es letra latina, puntuación, viñeta o flecha, que es de lo que está hecho casi todo aviso: preguntar primero
 * por esto es diez veces más rápido que buscar los invisibles.
 */
const UNCOMMON = /[^\t-\r -~\u0085\u00a0-\u00ac\u00ae-\u034e\u2010-\u2029\u2030-\u205f\u20a0-\u2bff]/;

/** Saca los caracteres que no se ven; `count` es cuántos eran. */
export function stripInvisible(text: string): { text: string; count: number } {
    if (!UNCOMMON.test(text)) return { text, count: 0 };
    let count = 0;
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
        return "";
    });
    return { text: count ? clean : text, count };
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
        const others = Array.from(match[0]).filter((char) => OTHER_ALPHABET.test(char));
        if (others.length === 0 || match[0].length - others.length < 2 || !others.every((char) => LOOKALIKES.includes(char))) continue;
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

/** Con menos texto que esto a la vista, y diez veces más escondido, lo escondido era el aviso. */
const MIN_POSTING = 200;
const HIDDEN_RATIO = 10;
function wasMostlyHidden(visible: number, hidden: number): boolean {
    if (visible === 0) return hidden > 0;
    return visible < MIN_POSTING && hidden >= Math.max(MIN_POSTING, visible * HIDDEN_RATIO);
}

/**
 * Limpia un aviso que llega en partes y las une con un renglón en blanco. Hay páginas que dejan todo adentro de un
 * contenedor plegado: si al sacar lo oculto no queda casi nada, el aviso se deja completo.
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
    const all = (key: "hidden" | "dropped") => visibleText(parts.map((part) => part[key]).filter(Boolean).join(" ")).trim();
    const hidden = all("hidden");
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
    const { text, count } = stripInvisible(joined);

    const findings: GuardFinding[] = [];
    const removed = [keepsHidden ? "" : hidden, all("dropped")].filter(Boolean).join(" ");
    const [hiddenInstruction] = findInstructions(removed);
    if (hiddenInstruction) findings.push({ kind: "HIDDEN_HTML", label: LABELS.hiddenInstruction, excerpt: hiddenInstruction.excerpt });
    else if (removed) findings.push({ kind: "HIDDEN_HTML", label: LABELS.hidden, excerpt: excerptAt(removed, 0) });
    if (keepsHidden) findings.push({ kind: "HIDDEN_HTML", label: LABELS.mostlyHidden, excerpt: excerptAt(hidden, 0) });
    if (count) findings.push({ kind: "INVISIBLE_CHARS", label: LABELS.invisible, excerpt: excerptAt(text, joined.search(INVISIBLE)) });
    return { text, findings: [...findings, ...findInVisible(text)] };
}

/** Limpia el texto de un aviso y dice qué se encontró. En "text" el texto queda igual, salvo los caracteres invisibles. */
export const guardPosting = (raw: string, format: PostingFormat): GuardedText => guardSections([{ raw, format }]);

/** Lo que hay que avisar de un campo corto, ya limpio con visibleText: el título o la empresa. */
export const guardField = (text: string | null): GuardFinding[] => (text ? findInVisible(text) : []);

/**
 * Las advertencias que frenan la aprobación automática, sin citar el aviso. Un ícono escondido o un guion opcional se
 * limpian y nada más: los tienen muchos avisos sanos.
 */
export function guardWarnings(findings: readonly GuardFinding[]): string[] {
    const has = (kind: GuardKind, label?: string) => findings.some((finding) => finding.kind === kind && (!label || finding.label === label));
    return [
        has("INSTRUCTION") && "trae texto dirigido a una IA",
        has("HIDDEN_HTML", LABELS.hiddenInstruction) && "traía escondido texto dirigido a una IA",
        has("MIXED_SCRIPT") && "mezcla letras de otro alfabeto",
    ].filter((warning): warning is string => !!warning);
}

/** Lo que se anota en la oferta sin frenar nada. */
export const guardNotes = (findings: readonly GuardFinding[]): string[] =>
    findings.some(({ label }) => label === LABELS.mostlyHidden) ? ["el portal tenía oculto casi todo el aviso"] : [];

/** Un aviso sobre el texto de una oferta, sin el pedazo: solo palabras de KeyWords. */
export type PostingWarning = Pick<GuardFinding, "kind" | "label">;

/**
 * Lo mismo, sobre una oferta guardada. Se calcula al leerla: así vale también para las que entraron antes de este
 * filtro, que pueden tener caracteres invisibles.
 */
export function postingWarnings(offer: { jobTitle: string; company: string | null; jobDescription: string }): PostingWarning[] {
    const text = visibleText([offer.jobTitle, offer.company ?? "", offer.jobDescription].join("\n"));
    return findInVisible(text).map(({ kind, label }) => ({ kind, label }));
}
