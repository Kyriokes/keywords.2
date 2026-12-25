// Dónde dice la oferta qué pide: la sección de requisitos, y qué de eso es obligatorio. Funciones puras, sin diccionario.
import { findMarks, headingKind, introKind, isUnknownTitle, opensOtherPart, type MarkKind, type SectionKind } from "./requirementLabels";

/** Encabezados con los que las ofertas presentan los requisitos, en inglés y en castellano. */
const REQUIREMENTS_HEADING =
    /\b(requirements?|requisitos|must[- ]haves?|what you.?ll need|what you need|what you bring|qualifications|what we.?re looking for|who you are|about you|perfil buscado|lo que buscamos|que buscamos|skills? (?:required|needed)|tecnolog[ií]as requeridas|conocimientos (?:requeridos|excluyentes)|excluyentes?)\b/i;

/** Después del encabezado, lo que entra en la sección antes de que empiecen los beneficios. */
const SECTION_LENGTH = 1_500;

/**
 * El tramo de la descripción que lista los requisitos (hasta 1.500 caracteres después del encabezado),
 * o vacío si la oferta no separa una sección así. Lo que se nombra ahí es lo que de verdad piden.
 */
export function requirementsSection(description: string): string {
    const match = REQUIREMENTS_HEADING.exec(description);
    if (!match) return "";
    return description.slice(match.index, match.index + SECTION_LENGTH);
}

/** Una sección que sigue de largo más que esto ya es otra cosa que no se reconoció. */
const MAX_SPLIT_SECTION = 4_000;

/** Un número o una letra también arman lista ("1.", "a)"). */
const BULLET = /^(?:[-*•·‣▪●○◦–—✓✔➤►]|\d{1,2}[.)]|[a-z]\))\s+/i;
/** Fin de oración: un punto seguido de mayúscula, salvo en una abreviatura ("e.g. Kafka"). */
const SENTENCE_END = /(?<=[.!?])(?<!\b(?:e\.g|i\.e|p\. ?ej|ej|etc|vs)\.)\s+(?=[\p{Lu}¿¡"“(])/u;
/** Lo que separa un encabezado de lo que trae en el mismo renglón: "Requisitos: Java", "Requisitos - Java". */
const HEADING_SEPARATOR = /:|\s[-–—]\s/;

interface Line {
    text: string;
    bullet: boolean;
    /** Qué tan importante es como título: 1 a 6 con #, 7 en negrita, 8 sin formato. */
    rank: number;
}

const PLAIN_RANK = 8;

function readLine(raw: string): Line {
    let text = raw.trim();
    const hashes = /^#{1,6}(?=\s)/.exec(text)?.[0].length ?? 0;
    text = text.slice(hashes).trimStart();
    const marker = BULLET.exec(text)?.[0] ?? "";
    text = text.slice(marker.length);
    const bold = /^(?:\*\*|__)/.test(text) && /(?:\*\*|__):?$/.test(text);
    return { text: text.replace(/\*\*|__/g, "").trim(), bullet: marker !== "", rank: hashes || (bold ? PLAIN_RANK - 1 : PLAIN_RANK) };
}

const hasContent = (text: string) => /[\p{L}\p{N}]/u.test(text);

/**
 * Reparte una frase de la sección `inherited` según sus marcas: "Java, se valora Kotlin" es Java de la sección y
 * Kotlin deseable. Una marca al final alcanza a toda la frase, salvo que esté adentro de un paréntesis o detrás de
 * un punto y coma.
 */
function splitByMarks(sentence: string, inherited: SectionKind, emit: (kind: SectionKind, text: string) => void) {
    // La marca que está hablando de lo que sigue, si hay
    let open: { kind: MarkKind; inParens: boolean } | null = null;
    let last: MarkKind | null = null;
    let position = 0;
    const unmarked = (text: string) => {
        if (!open) return emit(inherited, text);
        const close = open.inParens ? text.indexOf(")") : -1;
        emit(open.kind, close < 0 ? text : text.slice(0, close));
        if (close >= 0) emit(inherited, text.slice(close));
    };
    for (const mark of findMarks(sentence)) {
        const text = sentence.slice(position, mark.start);
        if (mark.leads) {
            unmarked(text);
            open = { kind: mark.kind, inParens: text.trimEnd().endsWith("(") };
        } else {
            // De lo que hay antes de la marca, desde dónde habla de eso
            const paren = text.lastIndexOf("(");
            const ownParens = paren > text.lastIndexOf(")") && hasContent(text.slice(paren));
            const from = ownParens ? paren : Math.max(text.lastIndexOf(";"), open && open.kind !== mark.kind ? text.lastIndexOf(",") : -1);
            if (from >= 0) unmarked(text.slice(0, from));
            emit(mark.kind, text.slice(Math.max(from, 0)));
            open = null;
        }
        last = mark.kind;
        position = mark.end;
    }
    const rest = sentence.slice(position);
    // Lo que sigue a una marca que ya cerró ("Kafka (deseable), Java") vuelve a ser de la sección
    if (open || last === null || /^\s*[;)]/.test(rest)) unmarked(rest);
    else emit(last, rest);
}

/**
 * Lo que la oferta exige y lo que le suma, como texto. Sigue los encabezados ("Requisitos", "Nice to have") hasta
 * el próximo que habla de otra cosa, y adentro de una sección manda lo que diga cada renglón ("Kafka is a plus",
 * "excluyente"). Sin encabezados las dos quedan vacías.
 *
 * Entre alternativas ("React o Vue", "Java/Kotlin/Go") no distingue: quedan todas. La barra tanto separa opciones
 * como cosas que se piden juntas ("HTML/CSS"), y con el texto solo no se sabe.
 */
export function splitRequirements(description: string): { required: string; preferred: string } {
    const lines = description.split(/\r?\n/).map(readLine);
    // El próximo renglón con texto, para saber si un título suelto presenta otra lista
    const nextIsBullet: boolean[] = new Array(lines.length).fill(false);
    for (let i = lines.length - 2; i >= 0; i--) nextIsBullet[i] = lines[i + 1].text ? lines[i + 1].bullet : nextIsBullet[i + 1];

    const found: Record<MarkKind, { text: string; line: number }[]> = { required: [], preferred: [] };
    let section: { kind: SectionKind; rank: number; hasBullets: boolean; length: number } | null = null;

    lines.forEach((line, i) => {
        if (!line.text) return;
        const open = (kind: SectionKind) => {
            section = { kind, rank: line.rank, hasBullets: false, length: 0 };
        };
        const add = (sentence: string) => {
            if (!section || section.kind === "other") return;
            section.length += sentence.length;
            if (section.length > MAX_SPLIT_SECTION) return;
            splitByMarks(sentence, section.kind, (kind, text) => {
                if ((kind === "required" || kind === "preferred") && hasContent(text)) found[kind].push({ text: text.trim(), line: i });
            });
        };

        const sentences = line.text.split(SENTENCE_END);
        for (const sentence of sentences) {
            const separator = HEADING_SEPARATOR.exec(sentence);
            const label = separator ? sentence.slice(0, separator.index) : sentence;
            const content = separator ? sentence.slice(separator.index + separator[0].length) : "";
            const alone = !hasContent(content);
            // Un ítem de la lista solo es encabezado si no trae nada más: "• Requisitos:" sí, "- Deseable: Swift" no
            const canBeHeading = line.bullet
                ? alone && sentences.length === 1 && (separator !== null || line.rank < PLAIN_RANK)
                : separator !== null || /\?$/.test(sentence) || (sentences.length === 1 && !/\.$/.test(sentence));
            const kind = canBeHeading ? headingKind(label) ?? (separator && alone ? introKind(label) : null) : null;
            if (kind) {
                open(kind);
                add(content);
            } else if (!line.bullet && opensOtherPart(sentence)) {
                open("other");
            } else if (section && sentences.length === 1 && alone && closesAsTitle(line, i, separator !== null)) {
                open("other");
            } else {
                if (section) section.hasBullets ||= line.bullet;
                add(sentence);
            }
        }
    });

    /** Un título que no se reconoce cierra la sección si tiene su mismo formato o si presenta otra lista. */
    function closesAsTitle(line: Line, i: number, endsWithColon: boolean): boolean {
        if (!section || line.bullet || !isUnknownTitle(line.text)) return false;
        // Una pregunta sola en su renglón ("¿Por qué Acme?") siempre es un título
        if (line.text.endsWith("?")) return true;
        if (line.rank > section.rank) return false;
        if (line.rank < PLAIN_RANK) return true;
        const apart = endsWithColon || !lines[i - 1]?.text || !lines[i + 1]?.text;
        return section.hasBullets && nextIsBullet[i] && apart;
    }

    // Dos renglones que no estaban juntos se separan con una viñeta: si no, "React" y "Native" armarían otra tecnología
    const join = (parts: { text: string; line: number }[]) =>
        parts.reduce((text, part, i) => {
            if (i === 0) return part.text;
            const wrapped = part.line === parts[i - 1].line + 1 && !lines[part.line].bullet;
            return text + (wrapped ? "\n" : "\n• ") + part.text;
        }, "");
    return { required: join(found.required), preferred: join(found.preferred) };
}
