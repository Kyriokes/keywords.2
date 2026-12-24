// Si el mail dice que no. Todo lo que decide entre un rechazo y un proceso que sigue está acá, en dos preguntas:
//
// 1. ¿Hay una decisión sobre quien lo lee? (`strengthOf`) Una demora, o algo que cerró para los demás, no lo es.
// 2. ¿Algo dice, en presente o para dentro de poco, que su proceso sigue? (`saysItGoesOn`) Lo que se promete para
//    otra búsqueda, sin decir cuál, no cuenta.
//
// Con un sí y un no es un rechazo. Un "pero" después de un rechazo cuenta como un sí, salvo que
// sea una cortesía. Una frase nueva va en una de las listas de replyPhrases.ts, no en una regla aparte.
import {
    ABOUT_YOU,
    ANYWAY,
    APOLOGY,
    COMPLIMENT,
    COURTESY_CLOSING,
    DELAY,
    FAREWELL,
    FEEDBACK,
    FOR_NOW,
    FOR_SOMETHING,
    GENERIC_PROMISE,
    HELD_UP,
    INCLUDES_YOU,
    INTAKE,
    IN_THE_FUTURE,
    LIMIT,
    LIMIT_BEFORE,
    NOT_A_FIT,
    NOT_CLOSED_YET,
    NOT_YET,
    NOT_YET_AFTER,
    NO_PROGRESS,
    ONGOING,
    ONLY_CLOSED,
    PASSING_CAUSE,
    PENDING_NEWS,
    REASON,
    REGRET,
    REJECTION,
    REVIEWING_YOU,
    SMALL_TALK,
    STALLED,
    STILL_OPEN,
    THANKS,
    THE_OTHERS,
    THE_OTHERS_BEFORE,
    UNDECIDED,
    UNFULFILLED,
    YOUR_APPLICATION,
    YOUR_DECISION,
    isGeneral,
} from "./replyPhrases";
import { clauseAfter, correctionsOf, isNegated, matchesOf, partsAfter, type Match, type Part } from "./replyParts";
import { fold } from "./replyText";

/**
 * FIRM: decidieron sobre el usuario. WEAK: el puesto cerró o la postulación no avanzó, que es un rechazo solo si nada
 * dice que falta una respuesta. null: no es una decisión.
 */
type Strength = "FIRM" | "WEAK" | null;

function strengthOf(found: Match, part: Part): Strength {
    const { clause, match, after, before } = found;
    if (HELD_UP.test(after)) return null;
    const isNegative = /\b(?:no|not|unable|cannot|\w+n't)\b/.test(match);
    if (!isNegative && isNegated(found)) return null;
    if (ONLY_CLOSED.test(match)) return INTAKE.test(clause + match) || NOT_CLOSED_YET.test(clause) ? null : "WEAK";
    if (!isNegative) return "FIRM";

    if (NOT_YET.test(clause) || NOT_YET_AFTER.test(after) || THE_OTHERS.test(after) || THE_OTHERS_BEFORE.test(clause)) return null;
    if (!NO_PROGRESS.test(match)) return "FIRM";
    // "No avanzamos" puede ser una decisión o una demora: con un plazo o una causa que pasa, es una demora
    const isLimited = LIMIT.test(match + clauseAfter(after)) || (match.startsWith("no") && LIMIT_BEFORE.test(clause));
    // "Perdón la demora por las fiestas, no vamos a avanzar": esa causa es de la demora en escribir
    const isPassing = PASSING_CAUSE.test(clause + match + after) || (PASSING_CAUSE.test(before) && !APOLOGY.test(before));
    if (isLimited || isPassing) return null;
    if (!STALLED.test(clause + match)) {
        if (!FOR_NOW.test(clause + match + clauseAfter(after))) return "FIRM";
        return LIMIT.test(after) ? null : "WEAK";
    }
    const isAboutYou = ABOUT_YOU.test(match + after) || YOUR_APPLICATION.test(clause);
    return isAboutYou && !DELAY.test(part.text) ? "WEAK" : null;
}

const strengthsIn = (part: Part): Strength[] =>
    isGeneral(part.text) || YOUR_DECISION.test(part.text) || INCLUDES_YOU.test(part.text)
        ? []
        : matchesOf(REJECTION, part.text).map((found) => strengthOf(found, part)).filter((strength) => strength !== null);

function saysItGoesOn({ text, condition, source }: Part, isWeak: boolean): boolean {
    if (ONGOING.test(text)) return true;
    // Una pregunta espera una respuesta: puede ser por otro puesto
    if (source.includes("?")) return !SMALL_TALK.test(fold(source)) && !FEEDBACK.test(text);
    if (REVIEWING_YOU.test(text) && !IN_THE_FUTURE.test(text)) return true;
    if (GENERIC_PROMISE.test(text)) return false;
    if (STILL_OPEN.test(text) && !COURTESY_CLOSING.test(text)) return true;
    return isWeak && (UNDECIDED.test(text) || PENDING_NEWS.test(condition));
}

const isFarewell = ({ text }: Part) => !DELAY.test(text) && [FAREWELL, REGRET, GENERIC_PROMISE, UNFULFILLED, NOT_A_FIT].some((pattern) => pattern.test(text));
/** Lo que sigue a un rechazo en un "pero" y no cambia nada: un cumplido, las gracias, una promesa para lo que surja. */
const isCourtesy = (part: Part) =>
    isFarewell(part) || [THANKS, COURTESY_CLOSING, FEEDBACK].some((pattern) => pattern.test(part.text)) || (COMPLIMENT.test(part.text) && !FOR_SOMETHING.test(part.text));
/** Más que un saludo, una firma o un "gracias por postularte". */
const saysSomething = ({ text }: Part) => !THANKS.test(text) && /(?:\w+\W+){4}\w/.test(text);

/** Lo que corrige a un rechazo: un "pero", lo que sigue a "aunque no quedaste, …" o un "igual…" en la oración siguiente. */
const whatFollows = (parts: Part[], rejection: Part) => [
    ...correctionsOf(parts, rejection),
    ...partsAfter(parts, rejection).filter(({ sentence, text }) => (sentence === rejection.sentence ? rejection.isConcession : ANYWAY.test(text))),
];

/** Las frases que rechazan y las que dicen que el proceso sigue. Es un rechazo si hay de las primeras y no de las segundas. */
export function findRejection(parts: Part[]): { rejections: Part[]; against: Part[] } {
    const rejected = parts.map((part) => ({ part, strengths: strengthsIn(part) })).filter(({ strengths }) => strengths.length > 0);
    if (rejected.length === 0) return { rejections: [], against: [] };
    const isWeak = !rejected.some(({ strengths }) => strengths.includes("FIRM"));
    const rejections = rejected.map(({ part }) => part);
    // Que el puesto cerró, o que algo no avanzó "porque…", sin nada que suene a despedida, puede ser el comienzo de otra cosa
    const isUnclear = isWeak && !parts.some(isFarewell);
    const isUnexplained = (part: Part) => (rejections.includes(part) ? STALLED.test(part.text) && REASON.test(part.text) : saysSomething(part));
    // "No quedaste, pero…": si no es una cortesía, puede ser otro puesto
    const corrections = new Set(rejections.flatMap((part) => whatFollows(parts, part)).filter((part) => !rejections.includes(part) && !isCourtesy(part)));
    return { rejections, against: parts.filter((part) => saysItGoesOn(part, isWeak) || corrections.has(part) || (isUnclear && isUnexplained(part))) };
}
