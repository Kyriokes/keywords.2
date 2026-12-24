// El mail en tramos: cada oración, cortada en los "pero" y sin lo que depende de una condición, y las frases que hay en
// cada uno con su contexto. Lo usan todas las reglas de `classifyReply`.
import { BOILERPLATE, CLAUSE_END, CONCESSION, CONDITION, CONTRAST, COURTESY, FALSE_NEGATION, LIST_ITEM, NEGATION, STAGES, STARTS_WITH_CONTRAST, WELL_WISH } from "./replyPhrases";
import { fold } from "./replyText";

/** `matchAll` compila de nuevo la expresión en cada llamada: con miles de oraciones cortas, conviene buscar antes. */
const allMatches = (text: string, pattern: RegExp) => (text.search(pattern) === -1 ? [] : [...text.matchAll(pattern)]);

const clauseBefore = (text: string) => {
    let start = 0;
    for (const match of allMatches(text, CLAUSE_END)) start = match.index + match[0].length;
    return text.slice(start);
};

/** Lo que sigue dentro de la misma oración simple. */
export const clauseAfter = (text: string) => {
    const end = text.search(CLAUSE_END);
    return end === -1 ? text : text.slice(0, end);
};

/** Un tramo de una oración: hasta un "pero", y desde ahí. */
export interface Part {
    /** La oración de la que sale, para mostrarla. */
    source: string;
    sentence: number;
    /** Sin lo que depende de una condición. Vacío si no queda nada. */
    text: string;
    /** Hay una condición de verdad: lo que se promete ahí no vale. */
    isConditional: boolean;
    /** Lo que se sacó. */
    condition: string;
    /** "Pero…": lo que sigue corrige lo anterior. */
    isContrast: boolean;
    /** "Aunque nos gustó tu perfil, …": lo que dice no es la respuesta. */
    isConcession: boolean;
}

/** Saca lo que depende de una condición: desde ahí hasta el final y, si va después, la oración simple de la que depende. */
function withoutConditions(text: string, isQuestion: boolean): Pick<Part, "text" | "isConditional" | "condition"> {
    for (const { 0: opener, index } of allMatches(text, CONDITION)) {
        // "¿Cuándo podés?" pregunta; "cuando se reactive, te llamo" condiciona
        if (isQuestion && /^(?:cuando|when)$/.test(opener)) continue;
        if (COURTESY.test(text.slice(index))) continue;
        const before = text.slice(0, index);
        // "…, si avanzás": la coma pegada a la condición no separa lo que depende de ella
        const trimmed = before.replace(/[\s,;:]+$/, "");
        return { text: trimmed.slice(0, trimmed.length - clauseBefore(trimmed).length), isConditional: true, condition: text.slice(index) };
    }
    return { text, isConditional: false, condition: "" };
}

/** Las oraciones larguísimas se miran de a pedazos: el costo de mirar el contexto crece con el cuadrado del largo. */
const CHUNK_CHARS = 600;
/** Con más "pero" que estos en un pedazo, los últimos quedan juntos. */
const MAX_CONTRASTS = 4;
/** "Sr. " sin el punto: así la distancia entre dos frases se cuenta en palabras. */
const SENIORITY_DOT = /\b(s?sr|jr)\. /g;
const YES = /(^|[^\p{L}])s[íÍ](?![\p{L}])/giu;

export function partsOf(sentences: string[]): Part[] {
    const parts: Part[] = [];
    let inStages = false;
    sentences.forEach((source, sentence) => {
        // Al sacar los acentos, "sí" quedaría como una condición
        const folded = fold(source.normalize("NFC").replace(YES, "$1ok"))
            .replace(SENIORITY_DOT, "$1 ")
            .replace(BOILERPLATE, " ");
        inStages = STAGES.test(folded) || (inStages && LIST_ITEM.test(folded));
        if (inStages || WELL_WISH.test(folded) || /^\W*\d ?[.)] /.test(folded)) return;

        for (let start = 0; start < folded.length; start += CHUNK_CHARS) {
            const chunk = folded.slice(start, start + CHUNK_CHARS);
            const add = (text: string, isContrast: boolean, isConcession: boolean) => {
                if (/[a-z]{2}/.test(text)) parts.push({ source, sentence, isContrast, isConcession, ...withoutConditions(text, source.includes("?")) });
            };
            const cuts = allMatches(chunk, CONTRAST).map((match) => match.index).filter((index) => /\w/.test(chunk.slice(0, index))).slice(0, MAX_CONTRASTS);
            [0, ...cuts].forEach((from, index, all) => {
                const text = chunk.slice(from, all[index + 1]);
                const comma = text.indexOf(",");
                if (index === 0 && CONCESSION.test(text) && comma !== -1) {
                    add(text.slice(0, comma), false, true);
                    add(text.slice(comma + 1), false, false);
                } else add(text, index > 0 || STARTS_WITH_CONTRAST.test(text), false);
            });
        }
    });
    return parts;
}

export interface Match {
    match: string;
    /** Lo anterior dentro de la misma oración simple. */
    clause: string;
    after: string;
    before: string;
}

export function matchesOf(pattern: RegExp, text: string): Match[] {
    return allMatches(text, pattern).map(({ 0: match, index }) => {
        const before = text.slice(0, index);
        return { match, before, clause: clauseBefore(before), after: text.slice(index + match.length) };
    });
}

export const isNegated = ({ clause }: Match) => NEGATION.test(clause.replace(FALSE_NEGATION, " "));

const corrects = ({ text, isContrast }: Part) => isContrast && /\w{3}/.test(text.replace(CONTRAST, "")) && !/^\W*\w+\W+(?:si|if)\b/.test(text);

/** Lo que sigue a `part` en su oración y en la siguiente. */
export function partsAfter(parts: Part[], part: Part): Part[] {
    const start = parts.indexOf(part) + 1;
    let end = start;
    while (end < parts.length && parts[end].sentence <= part.sentence + 1) end++;
    return parts.slice(start, end);
}

/** Los "pero" que siguen a `part`, en la misma oración o al empezar la siguiente. "Pero si no podés, avisame" no cuenta. */
export function correctionsOf(parts: Part[], part: Part): Part[] {
    const next = partsAfter(parts, part);
    const following = next.find(({ sentence }) => sentence > part.sentence);
    return next.filter((other) => corrects(other) && (other.sentence === part.sentence || other === following));
}
