// Limpieza del mail que pega el usuario: qué parte escribió la empresa y qué es hilo citado, encabezado o pie legal.
// Puro, y con costo lineal: el texto lo escribe un tercero.
import { LIMITS } from "@/lib/validation";

/** Minúsculas, sin acentos y con apóstrofo recto: así se comparan las frases. */
export const fold = (text: string) =>
    text.normalize("NFD").replace(/\p{M}+/gu, "").replace(/[’‘`´]/g, "'").toLowerCase();

/** Un encabezado de mail al comienzo de una línea: "De:", "*Subject:*". */
const HEADER = /^\*{0,2}(de|from|para|to|cc|cco|bcc|enviado(?: el)?|sent|fecha|date|asunto|subject|responder a|reply-to)\*{0,2} ?:/i;
const SENDER = /^\*{0,2}(?:de|from)\*{0,2} ?:/i;
const SUBJECT = /^\*{0,2}(?:asunto|subject)\*{0,2} ?:\*{0,2}/i;
const RECIPIENTS = /^\*{0,2}(?:para|to|cc|cco|bcc|responder a|reply-to)\*{0,2} ?:/i;

/** "-----Mensaje original-----", "---------- Forwarded message ---------". */
const ORIGINAL_MESSAGE = /^[-_* ]{2,}(?:mensaje original|original message|mensaje reenviado|forwarded message|begin forwarded message)\b/i;

const MAX_ATTRIBUTION_LINES = 3;
const MAX_ATTRIBUTION_CHARS = 300;

/** Cuántas líneas ocupa desde acá un "El lun, 14 dic, Ana escribió:" (los clientes lo cortan en varias); 0 si no hay. */
function attributionLines(lines: string[], start: number): number {
    const first = lines[start].trim();
    if (first.length > MAX_ATTRIBUTION_CHARS || !(/^(?:el|on) /i.test(first) || first.includes("@"))) return 0;
    let joined = "";
    for (let count = 1; count <= MAX_ATTRIBUTION_LINES && start + count <= lines.length; count++) {
        const line = lines[start + count - 1].trim();
        if (!line || joined.length + line.length > MAX_ATTRIBUTION_CHARS) return 0;
        joined += ` ${line}`;
        if (/(?:escribi[oó]|ha escrito|wrote) ?:$/i.test(joined)) return count;
    }
    return 0;
}

/** Si en esta línea empieza el encabezado de otro mail: "De:" y, enseguida, otro dato como "Enviado:" o "Asunto:". */
const startsHeaderBlock = (lines: string[], index: number) =>
    SENDER.test(lines[index].trim()) && lines.slice(index + 1, index + 6).some((line) => HEADER.test(line.trim()));

/** Comienzos de un pie legal que solo lo son si enseguida dicen algo de `LEGAL_TERMS`. */
const LEGAL_OPENER =
    /^[*_ ]*(?:(?:este|esta) (?:mensaje|correo|e-?mail|mail|comunicacion|informacion)|(?:el contenido|la informacion)\b|(?:aviso|nota)\b|si (?:usted |vos |ud\.? )?(?:no es|ha recibido|recibio|recibiste)|this (?:e-?mail|message|communication|transmission)|the (?:information|contents?)\b|confidential|privacy|disclaimer|legal|if you (?:are not the|have received|received))/;
const LEGAL_TERMS = /confiden[ct]i|destinatari|privileg|intended (?:recipient|solely|only)|recipient/;
/** Líneas que por sí solas ya son el pie. */
const FOOTER =
    /^[*_ ]*(?:para dejar de recibir|si no (?:deseas?|queres|quiere) recibir|if you no longer wish|(?:click here )?to unsubscribe|unsubscribe|antes de imprimir|please consider the environment|de acuerdo (?:con|a) la ley|conforme a la ley|en cumplimiento de la ley)|equal opportunity employer|igualdad de oportunidades/;

/** Saca el pie legal de un párrafo: desde la línea en que empieza hasta el final. */
function withoutLegalFooter(paragraph: string[]): string[] {
    const folded = paragraph.map(fold);
    const start = folded.findIndex(
        (line, index) => FOOTER.test(line) || (LEGAL_OPENER.test(line) && LEGAL_TERMS.test(folded.slice(index, index + 3).join(" ")))
    );
    return start === -1 ? paragraph : paragraph.slice(0, start);
}

/** El texto con los saltos de línea parejos, sin caracteres invisibles y con el tope de largo. */
const normalize = (text: string) =>
    text
        .slice(0, LIMITS.replyText)
        .replace(/\r\n?/g, "\n")
        .replace(/[\u0000\u00AD\u200B\u2060\uFEFF]/g, "")
        .replace(/[\t\u00A0\u202F]/g, " ")
        // Un emoji cortado por el tope, o que ya venía roto, no llega a la base
        .toWellFormed();

/**
 * Lo que escribió la empresa: sin líneas con ">", sin el hilo que sigue a "El … escribió:" o a un encabezado, y sin pie
 * legal. Los encabezados del propio mail quedan. Si no queda nada (todo venía citado), devuelve el texto completo.
 */
export function stripQuoted(text: string): string {
    const lines = normalize(text).split("\n");
    const kept: string[] = [];
    let hasContent = false;

    for (let index = 0; index < lines.length; index++) {
        const line = lines[index].trim();
        if (line.startsWith(">")) continue;

        const attribution = attributionLines(lines, index);
        if (attribution > 0) {
            // Con la cita marcada con ">", la respuesta puede venir debajo; sin marcas, todo lo que sigue es el hilo
            let next = index + attribution;
            while (next < lines.length && !lines[next].trim()) next++;
            if (hasContent && !lines[next]?.trim().startsWith(">")) break;
            index += attribution - 1;
            continue;
        }
        if (ORIGINAL_MESSAGE.test(line)) {
            if (hasContent) break;
            continue;
        }
        if (hasContent && startsHeaderBlock(lines, index)) break;

        kept.push(line);
        if (line && (hasContent || !HEADER.test(line))) hasContent = true;
    }

    const paragraphs: string[][] = [[]];
    for (const line of kept) {
        if (line) paragraphs[paragraphs.length - 1].push(line);
        else paragraphs.push([]);
    }
    const body = paragraphs.map(withoutLegalFooter).filter((paragraph) => paragraph.length > 0);
    const isOnlyHeaders = body.every((paragraph) => paragraph.every((line) => HEADER.test(line)));
    return isOnlyHeaders ? withoutQuoteMarks(text) : body.map((paragraph) => paragraph.join("\n")).join("\n\n");
}

/** Todo el texto, también lo citado, sin las marcas ">". */
export const withoutQuoteMarks = (text: string) => normalize(text).replace(/^[> ]+/gm, "").trim();

/** Saca las líneas con las direcciones de quienes reciben el mail: son del usuario, no de la empresa. */
export const withoutRecipients = (text: string) =>
    text.split("\n").filter((line) => !RECIPIENTS.test(line)).join("\n");

export interface Sentence {
    text: string;
    isSubject: boolean;
}

/** Una línea así de larga seguida de otra es un párrafo cortado por el cliente de correo, no dos renglones. */
const WRAPPED_LINE = 50;

/** Las frases del mail, con las líneas cortadas ya unidas. De los encabezados queda solo el asunto. */
export function sentencesOf(cleanText: string): Sentence[] {
    const sentences: Sentence[] = [];
    let current: string[] = [];
    let lastLine = "";
    const flush = () => {
        const joined = current.join(" ").replace(/ +/g, " ").trim();
        if (joined) sentences.push(...joined.split(/(?<=[.!?;…]) /).map((text) => ({ text, isSubject: false })));
        current = [];
    };

    let inHeaders = true;
    for (const line of cleanText.split("\n")) {
        if (inHeaders && HEADER.test(line)) {
            if (SUBJECT.test(line)) {
                const text = line.replace(SUBJECT, "").replace(/ +/g, " ").trim();
                if (text) sentences.push({ text, isSubject: true });
            }
            continue;
        }
        if (line) inHeaders = false;
        const continues = lastLine.length >= WRAPPED_LINE || /^\p{Ll}/u.test(line);
        if (!line || !continues) flush();
        if (line) current.push(line);
        lastLine = line;
    }
    flush();
    return sentences;
}
