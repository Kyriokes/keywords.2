// Dónde dice la oferta qué pide: la sección de requisitos, y qué de eso es obligatorio. Funciones puras, sin diccionario.
import { headingKind, opensOtherPart, titleShape, type SectionKind } from "./requirementLabels";
import { introKind, isStatement, splitByMarks, startsRequiring, type MarkKind } from "./requirementMarks";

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
    interface Section {
        kind: SectionKind;
        rank: number;
        hasBullets: boolean;
        length: number;
    }
    let section: Section | null = null;
    // La sección a la que se vuelve en el renglón que sigue, si este era un encabezado con lo suyo al lado
    let resume: { section: Section | null } | null = null;

    lines.forEach((line, i) => {
        if (!line.text) return;
        if (resume) section = resume.section;
        resume = null;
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

        const before = section;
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
            const title = !kind && !line.bullet && sentences.length === 1 ? closedByTitle(alone ? line.text : label, i, separator !== null) : null;
            if (kind) {
                open(kind);
                add(content);
                // "Deseable: Kafka" entre renglones sin viñeta no dice nada del que sigue
                if (kind === "preferred" && !alone && !presentsList(i, before)) resume = { section: before };
            } else if (!line.bullet && opensOtherPart(sentence)) {
                open("other");
            } else if (title) {
                open(title);
                add(content);
            } else {
                // "Se requiere experiencia en Java." exige eso; lo que venga después, solo si lo dice
                if (!line.bullet && startsRequiring(sentence) && (section as Section | null)?.kind !== "required") open("mixed");
                else if (leavesPreferred(sentence, i, sentence === sentences[0])) open("mixed");
                if (section) (section as Section).hasBullets ||= line.bullet;
                add(sentence);
            }
        }
    });

    /** true si después del renglón viene una lista que es suya, y no la que ya venía. */
    function presentsList(i: number, before: Section | null): boolean {
        return nextIsBullet[i] && (!before?.hasBullets || !lines[i - 1]?.text);
    }

    /**
     * true si un renglón sin viñeta ya no es de los deseables ("Buscamos alguien con experiencia en Java."). Después
     * de una lista con viñetas, cualquiera que no sea la continuación del ítem anterior. En una lista sin viñetas, en
     * el mismo renglón o con formato de subtítulo de adentro, solo lo que se lee como una oración.
     */
    function leavesPreferred(sentence: string, i: number, startsLine: boolean): boolean {
        const line = lines[i];
        if (section?.kind !== "preferred" || section.length === 0 || line.bullet) return false;
        if (!section.hasBullets || isNested(line, section)) return isStatement(sentence);
        return !(startsLine && lines[i - 1]?.text && /^\p{Ll}/u.test(sentence));
    }

    /** true si el formato del renglón lo pone como subtítulo adentro de la sección ("###" bajo "##"). */
    function isNested(line: Line, parent: Section): boolean {
        return line.rank > parent.rank && line.rank < PLAIN_RANK;
    }

    /** Qué abre un título que no es de requisitos: otra parte del aviso, una lista sin clase, o nada (null) si no la cierra. */
    function closedByTitle(title: string, i: number, hasSeparator: boolean): SectionKind | null {
        const line = lines[i];
        const shape = section && titleShape(title);
        if (!section || !shape) return null;
        const alone = title === line.text;
        // Una pregunta sola en su renglón ("¿Por qué Acme?") siempre es un título
        if (title.endsWith("?")) return shape === "unknown" ? "other" : null;
        const presentsNext = section.hasBullets && nextIsBullet[i] && (hasSeparator || !lines[i - 1]?.text || !lines[i + 1]?.text);
        if (section.kind === "preferred") {
            // Ante la duda no sigue siendo deseable. Un subtítulo es de los deseables si va pegado al encabezado o si su formato lo dice
            if (section.length === 0 || isNested(line, section)) return null;
            if (shape === "topic") return "mixed";
            return alone && (line.rank < PLAIN_RANK || presentsNext || hasSeparator) ? "other" : null;
        }
        if (shape === "topic" || !alone || line.rank > section.rank) return null;
        return line.rank < PLAIN_RANK || presentsNext ? "other" : null;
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
