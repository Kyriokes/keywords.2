/**
 * Saca de un HTML lo que el navegador no muestra: ahí se esconde texto para que lo lea una IA y no quien mira el aviso.
 * Mira solo los estilos en línea y los atributos; no interpreta hojas de estilo ni clases. La idea y la lista de formas
 * de esconder salen de career-ops (MIT, ver THIRD_PARTY_NOTICES.md); este recorrido es propio.
 *
 * Perder parte de un aviso real es peor que dejar pasar un ataque: ante un tag o un comentario mal cerrado no se sigue
 * al navegador, que se llevaría todo lo que viene después; se saltea hasta el próximo ">" y el resto queda.
 *
 * El HTML es de terceros: se recorre una sola vez, hacia adelante, y nada vuelve a mirar lo que ya pasó.
 */

import { decodeEntities } from "./html";

const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
/** Abrir uno de estos cierra el <p> que haya quedado abierto. */
const CLOSES_P = new Set(
    "address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr main menu nav ol p pre section summary table ul".split(" ")
);
/** Bloques: el cierre de una etiqueta de texto (</span>) que quedó afuera de uno no la cierra. */
const BLOCKS = new Set([...CLOSES_P, ..."li dd dt td th tr tbody thead tfoot caption button body".split(" ")]);
/** Estas sí se cierran aunque quede un bloque abierto adentro. */
const FORMATTING = new Set("a b big code em font i nobr s small strike strong tt u".split(" "));
/** Las que casi nunca traen su cierre: cuáles termina abrir otra, salvo que haya un contenedor nuevo en el medio. */
const IMPLIED_END: Record<string, { ends: string[]; within: string[] }> = {
    li: { ends: ["li"], within: ["ul", "ol", "menu", "td", "th"] },
    dt: { ends: ["dt", "dd"], within: ["dl"] },
    dd: { ends: ["dt", "dd"], within: ["dl"] },
    td: { ends: ["td", "th"], within: ["table"] },
    th: { ends: ["td", "th"], within: ["table"] },
    tr: { ends: ["tr"], within: ["table"] },
    tbody: { ends: ["thead", "tbody", "tfoot"], within: ["table"] },
    tfoot: { ends: ["thead", "tbody", "tfoot"], within: ["table"] },
};
const P_END = { ends: ["p"], within: ["td", "th", "caption", "button"] };

/** Hasta este tamaño de letra no se lee nada. */
const TINY_FONT_PX = 1;
const TRANSPARENT = 0.01;
/** Corrido esta distancia, queda afuera de cualquier pantalla. */
const OFF_SCREEN_PX = 999;

const UNIT_PX: Record<string, number> = {
    "": 1, px: 1, pt: 4 / 3, pc: 16, em: 16, rem: 16, ex: 8, ch: 8, "%": 0.16, vw: 10, vh: 10, cm: 37.8, mm: 3.78, in: 96,
};

/** Un largo de CSS en píxeles, aproximado; undefined si no es un número con su unidad. */
function toPx(value: string | undefined): number | undefined {
    const [, number, unit = ""] = value?.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))([a-z]+|%)?$/) ?? [];
    return number === undefined || !Object.hasOwn(UNIT_PX, unit) ? undefined : Number(number) * UNIT_PX[unit];
}

/** Las propiedades de un atributo style: gana la última, salvo que otra sea !important. */
function readStyle(style: string): Map<string, string> {
    const css = decodeEntities(style)
        .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "")
        // "display:\6eone" es display:none
        .replace(/\\(?:([0-9a-f]{1,6})\s?|(.))/gi, (_, hex?: string, char?: string) => (hex ? decodeEntities(`&#x${hex};`) : char!))
        .toLowerCase();
    const values = new Map<string, string>();
    const important = new Set<string>();
    for (const declaration of css.split(";")) {
        const colon = declaration.indexOf(":");
        if (colon < 0) continue;
        const property = declaration.slice(0, colon).trim();
        const [value, flag] = declaration.slice(colon + 1).split("!");
        if (important.has(property) && flag === undefined) continue;
        if (flag !== undefined) important.add(property);
        values.set(property, value.trim());
    }
    return values;
}

const isFar = (value: string | undefined) => Math.abs(toPx(value) ?? 0) >= OFF_SCREEN_PX;

function isOffScreen(style: Map<string, string>): boolean {
    if (isFar(style.get("text-indent"))) return true;
    if (["margin", "margin-left", "margin-top"].some((name) => style.get(name)?.startsWith("-") && isFar(style.get(name)?.split(/\s/, 1)[0]))) return true;
    if (/^(absolute|fixed|relative)$/.test(style.get("position") ?? "") && ["left", "right", "top", "bottom"].some((name) => isFar(style.get(name)))) return true;
    const shift = style.get("transform")?.match(/translate(?:x|y|3d)?\(\s?([^\s,)]{1,20})(?:\s?,\s?([^\s,)]{1,20}))?/);
    return !!shift && (isFar(shift[1]) || isFar(shift[2]));
}

/** El tamaño de letra, también el de la forma corta ("font: 0/0 a"). */
function fontPx(style: Map<string, string>): number | undefined {
    const size = style.get("font-size") ?? style.get("font")?.match(/(?:^|\s)(0|[\d.]{1,10}(?:px|pt|em|rem|%))(?=[\s/]|$)/)?.[1];
    return toPx(size);
}

/** Lo que un elemento dice de sí mismo; undefined es que toma lo del que lo contiene. */
interface Visibility {
    /** No se ve, y nada de adentro puede volver a verse. */
    gone: boolean;
    /** visibility y tamaño de letra se heredan, pero uno de adentro los puede cambiar y volver a verse. */
    invisible?: boolean;
    tiny?: boolean;
    /** Está a la vista, pero escondido para los lectores de pantalla (un ícono, un separador). */
    decorative?: boolean;
}

function visibilityOf(tag: Tag): Visibility {
    const decorative = tag.attributes.get("aria-hidden")?.trim().toLowerCase() === "true";
    const style = readStyle(tag.attributes.get("style") ?? "");
    const display = style.get("display");
    const opacity = style.get("opacity");
    const visibility = style.get("visibility");
    const font = fontPx(style);
    return {
        gone:
            decorative ||
            tag.name === "template" ||
            display === "none" ||
            // Un display en línea le gana al atributo
            (tag.attributes.has("hidden") && display === undefined) ||
            (opacity !== undefined && parseFloat(opacity) / (opacity.endsWith("%") ? 100 : 1) <= TRANSPARENT) ||
            isOffScreen(style),
        invisible: visibility === undefined ? undefined : visibility === "hidden" || visibility === "collapse",
        tiny: font === undefined ? undefined : font <= TINY_FONT_PX,
        decorative,
    };
}

interface Tag {
    name: string;
    closing: boolean;
    selfClosing: boolean;
    /** Solo las que dicen si se ve. */
    attributes: Map<string, string>;
    /** Dónde termina. */
    end: number;
}

const WATCHED = new Set(["style", "hidden", "aria-hidden"]);
const isSpace = (char: string) => char === " " || char === "\n" || char === "\t" || char === "\r" || char === "\f";

/** A la comilla que abrió este valor le falta el cierre: la que lo terminó es de otro lado y en el medio quedó parte del aviso. */
function isRunaway(value: string, after: string | undefined): boolean {
    const firstClose = value.indexOf(">");
    const firstOpen = value.indexOf("<");
    // <a href="https://acme.com <p>Texto</p> <img alt="x">: el valor termina donde empezaba el de otro tag
    if (firstOpen >= 0 && value.trimEnd().endsWith("=")) return true;
    if (firstClose < 0) return false;
    // <a href="https://acme.com>Somos "Acme"</a>: después de una comilla de cierre no viene una letra
    if (after !== undefined && !isSpace(after) && after !== "/" && after !== ">") return true;
    // Un valor que es HTML entero (data-content="<b>x</b>") abre el tag antes de cerrarlo
    return (firstOpen < 0 || firstOpen > firstClose) && /<\/?[a-z]/i.test(value.slice(firstClose));
}

/**
 * Lee el tag que empieza en `start` ("<" o "</" y una letra) como el navegador: un ">" entre comillas no lo termina.
 * "UNCLOSED" si una comilla quedó sin cerrar y "ENDLESS" si se llegó al final sin encontrar dónde termina.
 */
function readTag(html: string, start: number): Tag | "UNCLOSED" | "ENDLESS" {
    const closing = html[start + 1] === "/";
    const nameStart = start + (closing ? 2 : 1);
    const { length } = html;
    let at = nameStart;
    while (at < length && !isSpace(html[at]) && html[at] !== "/" && html[at] !== ">") at++;
    const tag: Tag = { name: html.slice(nameStart, at).toLowerCase(), closing, selfClosing: false, attributes: new Map(), end: length };
    while (at < length) {
        const char = html[at];
        if (char === ">") return { ...tag, end: at + 1 };
        if (isSpace(char) || char === "/") {
            tag.selfClosing = char === "/";
            at++;
            continue;
        }
        tag.selfClosing = false;
        const attributeStart = at++;
        while (at < length && !isSpace(html[at]) && html[at] !== "/" && html[at] !== ">" && html[at] !== "=") at++;
        const attributeEnd = at;
        while (at < length && isSpace(html[at])) at++;
        let value = "";
        if (html[at] === "=") {
            at++;
            while (at < length && isSpace(html[at])) at++;
            const quote = html[at];
            if (quote === '"' || quote === "'") {
                const valueEnd = html.indexOf(quote, at + 1);
                if (valueEnd < 0) return "UNCLOSED";
                value = html.slice(at + 1, valueEnd);
                if (isRunaway(value, html[valueEnd + 1])) return "UNCLOSED";
                at = valueEnd + 1;
            } else {
                const valueStart = at;
                while (at < length && !isSpace(html[at]) && html[at] !== ">") at++;
                value = html.slice(valueStart, at);
            }
        }
        const name = attributeEnd - attributeStart <= 12 ? html.slice(attributeStart, attributeEnd).toLowerCase() : "";
        if (WATCHED.has(name) && !tag.attributes.has(name)) tag.attributes.set(name, value);
    }
    return "ENDLESS";
}

/** Un tag mal cerrado: el nombre y nada más. Lo que diga de cómo se ve no cuenta, porque no se sabe dónde termina. */
function bareTag(html: string, start: number, end: number): Tag {
    const [, slash, name] = html.slice(start, end).match(/^<(\/?)([^\s/>]+)/)!;
    return { name: name.toLowerCase(), closing: slash === "/", selfClosing: false, attributes: new Map(), end };
}

interface Frame {
    name: string;
    gone: boolean;
    invisible: boolean;
    tiny: boolean;
    /** Cuántos bloques hay abiertos hasta este, contándolo. */
    blocks: number;
}

const isHidden = (frame: Frame) => frame.gone || frame.invisible || frame.tiny;

export interface HtmlScan {
    /** El HTML sin lo que no se ve. */
    html: string;
    /** El contenido de los elementos que estaban escondidos. */
    hidden: string[];
    /** Lo que nunca es parte del aviso aunque se destape todo: los comentarios. */
    dropped: string[];
}

/** Separa lo que se ve de lo que no. Con `keepHidden` queda todo, salvo los comentarios, los scripts y los estilos. */
export function scanHtml(html: string, { keepHidden = false } = {}): HtmlScan {
    const root: Frame = { name: "", gone: false, invisible: false, tiny: false, blocks: 0 };
    const stack: Frame[] = [root];
    /** En qué lugares de la pila está cada etiqueta: buscarla recorriendo la pila no sería lineal. */
    const places = new Map<string, number[]>();
    const lastPlace = (name: string) => places.get(name)?.at(-1) ?? -1;
    const hidden: string[] = [];
    const dropped: string[] = [];
    let out = "";
    let chunk = "";

    const current = () => stack[stack.length - 1];
    const flush = () => {
        if (chunk.trim()) hidden.push(chunk);
        chunk = "";
    };
    const write = (text: string) => {
        if (isHidden(current())) chunk += text;
        else out += text;
    };
    /** Un tag que no esconde lo de adentro del todo conserva su salto de línea o su viñeta. */
    const writeTag = (text: string, frame: Frame) => {
        if (frame.gone) chunk += text;
        else out += text;
    };
    const popTo = (place: number) => {
        while (stack.length > place) places.get(stack.pop()!.name)!.pop();
        if (!isHidden(current())) flush();
    };
    const endImplied = ({ ends, within }: { ends: string[]; within: string[] }) => {
        const place = Math.max(...ends.map(lastPlace));
        if (place > Math.max(...within.map(lastPlace))) popTo(place);
    };
    const open = (tag: Tag, raw: string) => {
        if (CLOSES_P.has(tag.name)) endImplied(P_END);
        if (Object.hasOwn(IMPLIED_END, tag.name)) endImplied(IMPLIED_END[tag.name]);
        const parent = current();
        if (VOID.has(tag.name)) return writeTag(raw, parent);
        const own: Visibility = keepHidden ? { gone: false } : visibilityOf(tag);
        // <i aria-hidden="true"/>: el navegador lo deja abierto, pero lo que sigue está a la vista
        if (own.decorative && tag.selfClosing) return;
        const frame: Frame = {
            name: tag.name,
            gone: parent.gone || own.gone,
            invisible: own.invisible ?? parent.invisible,
            tiny: own.tiny ?? parent.tiny,
            blocks: parent.blocks + (BLOCKS.has(tag.name) ? 1 : 0),
        };
        // "Remoto<span aria-hidden="true"> · </span>Argentina": sin el separador las palabras quedarían pegadas
        if (own.decorative && !isHidden(parent)) out += " ";
        if (!frame.gone || parent.gone) writeTag(raw, frame);
        const list = places.get(tag.name);
        if (list) list.push(stack.length);
        else places.set(tag.name, [stack.length]);
        stack.push(frame);
        if (!isHidden(frame)) flush();
    };
    const close = (tag: Tag, raw: string) => {
        const place = lastPlace(tag.name);
        const crossesBlock = place > 0 && !BLOCKS.has(tag.name) && !FORMATTING.has(tag.name) && current().blocks > stack[place].blocks;
        if (place < 0) return writeTag(raw, current());
        if (crossesBlock) return;
        const frame = stack[place];
        popTo(place);
        if (!frame.gone || current().gone) writeTag(raw, frame);
    };

    const { length } = html;
    // Sin cierre no hay para qué volver a buscarlo: cada tipo se busca hasta el final una sola vez
    const noCloser = new Set<string>();
    /** El próximo ">", y el próximo fin de comentario: se buscan de nuevo recién cuando quedaron atrás. */
    let bracket = -1;
    let commentEnd: { start: number; end: number } | null = { start: -1, end: -1 };
    const findCommentEnd = (from: number) => {
        if (commentEnd && commentEnd.start < from) {
            const closer = /--!?>/g;
            closer.lastIndex = from;
            const match = closer.exec(html);
            commentEnd = match && { start: match.index, end: closer.lastIndex };
        }
        return commentEnd;
    };
    // Si un tag llegó hasta el final sin terminar, desde ahí ningún ">" entre comillas cuenta: cada uno volvería a recorrer todo
    let trustsQuotes = true;
    const tagAt = (start: number): Tag => {
        const tag = trustsQuotes ? readTag(html, start) : readTag(html.slice(start, bracket + 1), 0);
        if (tag === "ENDLESS") trustsQuotes = false;
        if (typeof tag === "string") return bareTag(html, start, bracket + 1);
        return trustsQuotes ? tag : { ...tag, end: bracket + 1 };
    };

    let at = 0;
    while (at < length) {
        const next = html.indexOf("<", at);
        if (next < 0) {
            write(html.slice(at));
            break;
        }
        if (next > at) write(html.slice(at, next));
        if (bracket < next) bracket = html.indexOf(">", next);
        if (bracket < 0) {
            // Sin ningún ">" más no queda ningún tag: es texto
            write(html.slice(next).replace(/</g, "&lt;"));
            break;
        }
        if (html.startsWith("<!--", next)) {
            // "<!-->" ya es un comentario entero
            const end = findCommentEnd(next + 2);
            const inner = html.indexOf("<!--", next + 4);
            // Con otro comentario adentro, el cierre es de ese y a este le falta
            const isClosed = end !== null && (inner < 0 || inner > end.start);
            const comment = html.slice(next + 4, isClosed ? end.start : bracket);
            if (comment.trim()) dropped.push(comment);
            at = isClosed ? end.end : bracket + 1;
            continue;
        }
        if (/[!?]/.test(html[next + 1] ?? "")) {
            at = bracket + 1;
            continue;
        }
        if (!/^<\/?[a-z]/i.test(html.slice(next, next + 3))) {
            // No es un tag ("< 5 años"): escapado, nadie lo confunde después con uno
            write("&lt;");
            at = next + 1;
            continue;
        }
        const tag = tagAt(next);
        at = tag.end;
        const raw = html.slice(next, tag.end);
        // Con un ">" entre comillas, quien saque los tags después lo cortaría ahí y dejaría el resto como texto
        const plainTag = raw.indexOf(">") < raw.length - 1 ? `<${tag.closing ? "/" : ""}${tag.name}>` : raw;
        if (!tag.closing && (tag.name === "script" || tag.name === "style") && !noCloser.has(tag.name)) {
            const closer = tag.name === "script" ? /<\/script/gi : /<\/style/gi;
            closer.lastIndex = tag.end;
            const match = closer.exec(html);
            if (match) {
                const end = html.indexOf(">", match.index);
                // Al cierre le falta el ">": lo que sigue es texto
                at = end < 0 ? closer.lastIndex : end + 1;
                continue;
            }
            noCloser.add(tag.name);
        }
        if (tag.closing) close(tag, plainTag);
        else open(tag, plainTag);
    }
    flush();
    return { html: out, hidden, dropped };
}

/** Saca el HTML que el navegador no muestra; `removed` es lo que se sacó. Recibe el HTML ya decodificado (readableHtml). */
export function stripHiddenHtml(html: string): { html: string; removed: string[] } {
    const scan = scanHtml(html);
    return { html: scan.html, removed: [...scan.hidden, ...scan.dropped] };
}
