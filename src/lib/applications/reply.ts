// Qué dice el mail de la empresa: un rechazo, una entrevista, una oferta… Se reconoce con reglas propias, sin IA: el
// texto no sale de donde se lo analiza. Puro, y con costo lineal porque el mail lo escribe un tercero.
//
// Equivocarse de tipo es mucho peor que no saber: se responde solo con una frase firme y sin nada que la contradiga.
// Todo lo demás es UNKNOWN y lo elige el usuario. Las frases están en replyPhrases.ts.
//
// La idea de mirar el contexto de cada frase (negaciones, condiciones, lo citado) sale de career-ops (reply-matcher.mjs
// e invite-match.mjs); las frases son de acá.
import { LIMITS } from "@/lib/validation";
import {
    ABOUT_CANDIDATES,
    ABOUT_STARTING,
    ABOUT_YOU,
    ACTION,
    ALREADY_HAPPENED,
    BOILERPLATE,
    CLAUSE_END,
    COMPANY_DOES,
    CONCESSION,
    CONDITION,
    CONTRAST,
    DELAY,
    COURTESY,
    COURTESY_CLOSING,
    FALSE_NEGATION,
    FEEDBACK,
    FIRST,
    HARMLESS,
    HELD_UP,
    INCLUDES_YOU,
    INTAKE,
    INTERVIEW,
    IN_THE_FUTURE,
    JUST_IN_CASE,
    LATER,
    LIST_ITEM,
    NEGATION,
    NEXT_STAGE,
    NOT_YET,
    NOT_YET_AFTER,
    NO_PROGRESS,
    OFFER,
    ONGOING,
    ONLY_CLOSED,
    PAST_DATE,
    RECEIPT_FILLER,
    RECEIPT_TITLE,
    RECEIVED,
    REGRET,
    REJECTION,
    SALES,
    SEAT,
    SETBACK,
    SMALL_TALK,
    STAGES,
    STILL_OPEN,
    THANKS,
    THANKS_FOR_APPLYING,
    TODAY,
    UNDECIDED,
    UNFULFILLED,
    WELL_WISH,
    WILL_REVIEW,
    WISH,
    YOUR_APPLICATION,
    YOUR_DECISION,
    isGeneral,
} from "./replyPhrases";
import { fold, sentencesOf, stripQuoted } from "./replyText";

export { matchReply } from "./replyMatch";

/** ACTION: piden algo (una prueba, datos, un formulario). RECEIPT: acuse automático. UNKNOWN: decide el usuario. */
export type ReplyKind = "INTERVIEW" | "REJECTION" | "OFFER" | "ACTION" | "RECEIPT" | "UNKNOWN";

/** `matchAll` compila de nuevo la expresión en cada llamada: con miles de oraciones cortas, conviene buscar antes. */
const allMatches = (text: string, pattern: RegExp) => (text.search(pattern) === -1 ? [] : [...text.matchAll(pattern)]);

const clauseBefore = (text: string) => {
    let start = 0;
    for (const match of allMatches(text, CLAUSE_END)) start = match.index + match[0].length;
    return text.slice(start);
};

/** Un tramo de una oración: hasta un "pero", y desde ahí. */
interface Part {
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
const YES = /(^|[^\p{L}])s[íÍ](?![\p{L}])/giu;

function partsOf(sentences: string[]): Part[] {
    const parts: Part[] = [];
    let inStages = false;
    sentences.forEach((source, sentence) => {
        // Al sacar los acentos, "sí" quedaría como una condición
        const folded = fold(source.normalize("NFC").replace(YES, "$1ok")).replace(BOILERPLATE, " ");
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
                } else add(text, index > 0 || /^\W*(?:pero|sin embargo|no obstante|but|however)\b/.test(text), false);
            });
        }
    });
    return parts;
}

interface Match {
    match: string;
    /** Lo anterior dentro de la misma oración simple. */
    clause: string;
    after: string;
    before: string;
}

function matchesOf(pattern: RegExp, text: string): Match[] {
    return allMatches(text, pattern).map(({ 0: match, index }) => {
        const before = text.slice(0, index);
        return { match, before, clause: clauseBefore(before), after: text.slice(index + match.length) };
    });
}

const isNegated = ({ clause }: Match) => NEGATION.test(clause.replace(FALSE_NEGATION, " "));

const rejectionsIn = (part: Part) =>
    isGeneral(part.text) || YOUR_DECISION.test(part.text) || INCLUDES_YOU.test(part.text) ? [] : matchesOf(REJECTION, part.text).filter((found) => {
        const isNegative = /\b(?:no|not|unable|cannot|\w+n't)\b/.test(found.match);
        if (HELD_UP.test(found.after)) return false;
        if (ONLY_CLOSED.test(found.match) && INTAKE.test(found.clause + found.match)) return false;
        // "Todavía no avanzamos con la búsqueda" es una demora
        if (isNegative && (NOT_YET.test(found.clause) || NOT_YET_AFTER.test(found.after))) return false;
        if (NO_PROGRESS.test(found.match) && DELAY.test(found.clause + found.match) && !ABOUT_YOU.test(found.after) && !YOUR_APPLICATION.test(found.clause)) return false;
        // "No podemos avanzar hoy con la entrevista" es un cambio de día
        if (isNegative && NO_PROGRESS.test(found.match) && TODAY.test(found.after)) return false;
        return isNegative || !isNegated(found);
    });

/** Lo bueno (una entrevista, una oferta, un pedido) vale solo si nada en la oración lo pone en duda. */
const promises = (part: Part, pattern: RegExp, isValid: (found: Match) => boolean = () => true) =>
    !part.isConditional &&
    !ABOUT_CANDIDATES.test(part.text) &&
    !UNFULFILLED.test(part.text) &&
    matchesOf(pattern, part.text).some((found) => !isNegated(found) && isValid(found));

/** `hasNextStage`: en alguna parte del mail queda una etapa por delante, y "seleccionada para el puesto" es para eso. */
const isOffer = (part: Part, hasNextStage: boolean) =>
    promises(part, OFFER, ({ match, clause, after }) => !FIRST.test(clause) && !SEAT.test(after) && !(hasNextStage && /seleccionad/.test(match)));
const isInterview = (part: Part) =>
    !FEEDBACK.test(part.text) &&
    !JUST_IN_CASE.test(part.text) &&
    !ABOUT_STARTING.test(part.text) &&
    !PAST_DATE.test(part.text) &&
    !IN_THE_FUTURE.test(part.text) &&
    (!LATER.test(part.text) || WISH.test(part.text)) &&
    promises(part, INTERVIEW, ({ clause, match, after }) => !FIRST.test(clause) && !SALES.test(after) && (!ALREADY_HAPPENED.test(clause) || WISH.test(clause + match)));
const isAction = (part: Part) => !FEEDBACK.test(part.text) && promises(part, ACTION, ({ before, clause }) => !COMPANY_DOES.test(before) && !THANKS.test(clause));
/** Una negada también es una duda: "no hace falta la entrevista". */
const isDeniedPromise = (part: Part) =>
    UNFULFILLED.test(part.text) || [OFFER, INTERVIEW].some((pattern) => matchesOf(pattern, part.text).some(isNegated));

/**
 * Un "no" que no se entiende, junto a una entrevista o una oferta, puede ser el que las anula: "queremos entrevistarte;
 * hoy no tenemos vacantes". Quedan afuera los de un cambio de horario y los de cortesía.
 */
const isUnclearNo = ({ text }: Part) => NEGATION.test(text.replace(FALSE_NEGATION, " ")) && !HARMLESS.test(text) && !HELD_UP.test(text);

const isSetback = ({ text }: Part) =>
    SETBACK.test(text) || YOUR_DECISION.test(text) || (REGRET.test(text) && !HARMLESS.test(text)) || (!isGeneral(text) && matchesOf(REJECTION, text).some(({ after }) => !HELD_UP.test(after)));

const corrects = ({ text, isContrast }: Part) => isContrast && /\w{3}/.test(text.replace(CONTRAST, "")) && !/^\W*\w+\W+(?:si|if)\b/.test(text);

/** Si después de `part` viene un "pero", en la misma oración o al empezar la siguiente. "Pero si no podés, avisame" no cuenta. */
function isCorrected(parts: Part[], part: Part): boolean {
    const next = parts.slice(parts.indexOf(part) + 1);
    const following = next.find(({ sentence }) => sentence > part.sentence);
    return (
        next.some((other) => other.sentence === part.sentence && corrects(other)) ||
        (following?.sentence === part.sentence + 1 && corrects(following))
    );
}

// --- El acuse ---

const GREETING = /^\W*(?:hola|buen[oa]s? (?:dias|tardes|noches|dia)|buenas|estimad[oa]s?(?:\/[ao])?|querid[oa]|hi|hello|hey|dear|good (?:morning|afternoon|evening))\b[\s,!¡]*(?:[\p{Lu}][\p{L}.'-]*[\s,!:]*|(?:applicant|candidate|candidato|candidata|postulante|there|all|a todos|como estas|como va)[\s,!:?]*){0,4}$/iu;
const SIGN_OFF = /^\W*(?:saludos(?: cordiales)?|(?:un )?(?:cordial |gran )?(?:saludo|abrazo)|atentamente|cordialmente|(?:muchas )?gracias|suerte|(?:kind|best|warm) (?:regards|wishes)|regards|best|sincerely|cheers|thanks|thank you|many thanks)\W*$/;
/** Un renglón de firma: solo nombres, sin puntuación de oración. */
const NAME_LINE = /^(?:\p{Lu}[\p{L}\p{N}.'&-]*|el|la|equipo|team|de|del|y|e|and|of|the|at|&|\||[-–—·,/])(?: (?:\p{Lu}[\p{L}\p{N}.'&-]*|el|la|equipo|team|de|del|y|e|and|of|the|at|&|\||[-–—·,/])){0,8}$/u;
const LINK = /^\W*(?:https?:\/\/|www\.)?[\w.-]+\.\w{2,}(?:\/\S*)?$|^\S+@\S+$/;
/** Más larga que esto no es un saludo ni una firma, y ningún acuse escribe así. */
const MAX_LINE_CHARS = 400;
/** Con una fecha, una hora o una decisión, ya no es solo un acuse. */
const NOT_A_RECEIPT =
    /\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|monday|tuesday|wednesday|thursday|friday|manana|hoy|tomorrow|today)\b|\b\d{1,2}(?::\d\d| ?(?:hs?|am|pm)\b)|\b(?:decidi|decisi|opta|elegi|eligi|seleccionad|contrata|cerra|chose|choose|hired|clos(?:ed|ing)|passed|fit\b|after the|late\b|twice|dos veces|repetid|duplica|after (?:\w+ )?(?:review|consideration))/;

/** Lo que se promete solo si eligen a la persona. */
const IF_SELECTED = /\b(?:perfil|avan[zc]\w*|(?:pre)?seleccionad\w*|selected|shortlisted|match|profile|qualif\w*|noticias|novedades|hear\w*)\b/;

/** Si todo el mail, sin saludo ni firma, es contenido de acuse. Un agradecimiento solo no alcanza. */
function isReceipt(sentences: string[], parts: Part[], subject: string): boolean {
    let isFirm = RECEIVED.test(fold(subject));
    let hasThanks = false;
    /** Cuenta cómo sigue: "lo vamos a revisar", "si avanzás te escribimos". */
    let explains = parts.some(({ condition }) => IF_SELECTED.test(condition));
    // Agrupados de una vez: buscarlos por cada oración sería cuadrático
    const partsBySentence = new Map<number, Part[]>();
    for (const part of parts) partsBySentence.set(part.sentence, [...(partsBySentence.get(part.sentence) ?? []), part]);
    for (const [index, source] of sentences.entries()) {
        const folded = fold(source);
        if (source.length > MAX_LINE_CHARS) return false;
        if (GREETING.test(source) || SIGN_OFF.test(folded) || NAME_LINE.test(source) || LINK.test(source) || RECEIPT_TITLE.test(folded)) continue;
        if (source.includes("?")) return false;
        for (const part of partsBySentence.get(index) ?? []) {
            if (!/\w{3}/.test(part.text)) continue;
            const { text } = part;
            if (isGeneral(text)) {
                explains = true;
                continue;
            }
            if (NEGATION.test(text) && !/respond|repl|monitor|individual/.test(text)) return false;
            if (part.isContrast || NOT_A_RECEIPT.test(text)) return false;
            const [received, thanks, review] = [RECEIVED, THANKS_FOR_APPLYING, WILL_REVIEW].map((pattern) => pattern.test(text));
            if (!received && !thanks && !review && !RECEIPT_FILLER.test(text)) return false;
            isFirm ||= received;
            hasThanks ||= thanks;
            explains ||= review;
        }
    }
    return isFirm || (hasThanks && explains);
}

const MAX_EVIDENCE = 3;

/**
 * Qué tipo de respuesta es, con las frases que lo dicen. Solo con una frase firme y nada que la contradiga; si no,
 * UNKNOWN, con las frases que hicieron dudar.
 */
export function classifyReply(text: string): { kind: ReplyKind; evidence: string[] } {
    const all = sentencesOf(stripQuoted(text));
    const body = all.filter(({ isSubject }) => !isSubject).map((sentence) => sentence.text);
    // Con "Re:" el asunto es de antes
    const subject = all.find(({ isSubject }) => isSubject)?.text ?? "";
    const isOwnSubject = !/^(?:re|rv|fwd?) ?:/i.test(subject);

    const parts = partsOf(body);
    const result = (kind: ReplyKind, ...groups: Part[][]) => {
        const chosen = new Set(groups.flat());
        // En el orden del mail
        const evidence = [...new Set(parts.filter((part) => chosen.has(part)).map(({ source }) => source))];
        return { kind, evidence: evidence.slice(0, MAX_EVIDENCE) };
    };

    const rejected = parts.map((part) => ({ part, found: rejectionsIn(part) })).filter(({ found }) => found.length > 0);
    const rejections = rejected.map(({ part }) => part);
    const hasNextStage = parts.some(({ text }) => NEXT_STAGE.test(text) && !ALREADY_HAPPENED.test(text) && !PAST_DATE.test(text));
    const offers = parts.filter((part) => isOffer(part, hasNextStage));
    const interviews = parts.filter(isInterview);
    const actions = parts.filter(isAction);
    const promised = [...offers, ...interviews, ...actions];

    if (rejections.length > 0) {
        const onlyClosed = rejected.every(({ found }) => found.every(({ match }) => ONLY_CLOSED.test(match)));
        const open = parts.filter(({ text, source }) => {
            if (ONGOING.test(text) || (onlyClosed && UNDECIDED.test(text) && !IN_THE_FUTURE.test(text))) return true;
            if (source.includes("?")) return !SMALL_TALK.test(fold(source)) && !FEEDBACK.test(text);
            return STILL_OPEN.test(text) && !COURTESY_CLOSING.test(text);
        });
        return promised.length > 0 || open.length > 0 ? result("UNKNOWN", rejections, promised, open) : result("REJECTION", rejections);
    }

    const doubts = parts.filter((part) => isSetback(part) || isDeniedPromise(part));
    if (promised.length > 0) {
        const corrected = [...offers, ...interviews].filter((part) => part.isConcession || isCorrected(parts, part));
        if (doubts.length > 0 || parts.some(isUnclearNo) || corrected.length > 0) return result("UNKNOWN", doubts, promised);
        // Una llamada para contar la oferta o los datos para el contrato van con la oferta; una entrevista, no
        if (offers.length > 0 && !interviews.some(({ text }) => /entrevista|interview/.test(text))) return result("OFFER", offers);
        if (interviews.length > 0 && offers.length === 0 && actions.length === 0) return result("INTERVIEW", interviews);
        if (actions.length > 0 && offers.length === 0 && interviews.length === 0) return result("ACTION", actions);
        return result("UNKNOWN", promised);
    }
    if (doubts.length > 0) return result("UNKNOWN", doubts);
    if (isReceipt(body, parts, isOwnSubject ? subject : "")) {
        const evidence = body.filter((sentence) => [RECEIVED, THANKS_FOR_APPLYING, WILL_REVIEW].some((pattern) => pattern.test(fold(sentence))));
        return { kind: "RECEIPT", evidence: (evidence.length > 0 ? evidence : [subject]).slice(0, MAX_EVIDENCE) };
    }
    return { kind: "UNKNOWN", evidence: [] };
}

/**
 * Lo que se propone guardar de la respuesta, hasta LIMITS.followUpNote caracteres: las frases que hicieron reconocer
 * el tipo o, si no hay, el comienzo del mail limpio. El usuario lo ve y lo edita antes.
 */
export function summarizeReply(text: string, evidence: string[]): string {
    const summary = (evidence.length > 0 ? evidence : sentencesOf(stripQuoted(text)).filter(({ isSubject }) => !isSubject).map((sentence) => sentence.text)).join(" ");
    if (summary.length <= LIMITS.followUpNote) return summary;
    const cut = summary.slice(0, LIMITS.followUpNote - 1);
    const lastSpace = cut.lastIndexOf(" ");
    // Un emoji partido al medio no se guarda
    return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut.replace(/[\uD800-\uDBFF]$/, "")).trimEnd()}…`;
}
