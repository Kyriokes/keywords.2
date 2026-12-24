// Si el mail dice que no. Todo lo que decide entre un rechazo y un proceso que sigue está acá, en dos preguntas:
//
// 1. ¿Hay una decisión sobre quien lo lee? (`strengthOf`) Una demora, o algo que cerró para los demás, no lo es.
// 2. ¿Algo dice, en presente o para dentro de poco, que su proceso sigue? (`saysItGoesOn`) Lo que se promete para
//    otra búsqueda, sin decir cuál, no cuenta.
//
// Con un sí y un no es un rechazo. Una frase nueva va en una de las dos listas de replyPhrases.ts, no en una regla aparte.
import {
    ABOUT_YOU,
    COURTESY_CLOSING,
    DELAY,
    FAREWELL,
    FEEDBACK,
    GENERIC_PROMISE,
    HELD_UP,
    INCLUDES_YOU,
    INTAKE,
    IN_THE_FUTURE,
    LIMIT,
    LIMIT_BEFORE,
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
    UNDECIDED,
    UNFULFILLED,
    YOUR_APPLICATION,
    YOUR_DECISION,
    isGeneral,
} from "./replyPhrases";
import { clauseAfter, isNegated, matchesOf, type Match, type Part } from "./replyParts";
import { fold } from "./replyText";

/**
 * FIRM: decidieron sobre el usuario. WEAK: el puesto cerró o la postulación no avanzó, que es un rechazo solo si nada
 * dice que falta una respuesta. null: no es una decisión.
 */
type Strength = "FIRM" | "WEAK" | null;

function strengthOf(found: Match, part: Part): Strength {
    const { clause, match, after } = found;
    if (HELD_UP.test(after)) return null;
    const isNegative = /\b(?:no|not|unable|cannot|\w+n't)\b/.test(match);
    if (!isNegative && isNegated(found)) return null;
    if (ONLY_CLOSED.test(match)) return INTAKE.test(clause + match) || NOT_CLOSED_YET.test(clause) ? null : "WEAK";
    if (!isNegative) return "FIRM";

    if (NOT_YET.test(clause) || NOT_YET_AFTER.test(after) || THE_OTHERS.test(after)) return null;
    if (!NO_PROGRESS.test(match)) return "FIRM";
    // "No avanzamos" puede ser una decisión o una demora: con un plazo o una causa que pasa, es una demora
    const isLimited = LIMIT.test(match + clauseAfter(after)) || (match.startsWith("no") && LIMIT_BEFORE.test(clause));
    if (isLimited || PASSING_CAUSE.test(part.text)) return null;
    if (!STALLED.test(clause + match)) return "FIRM";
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

const isFarewell = ({ text }: Part) => !DELAY.test(text) && [FAREWELL, REGRET, GENERIC_PROMISE, UNFULFILLED].some((pattern) => pattern.test(text));
/** Más que un saludo, una firma o un "gracias por postularte". */
const saysSomething = ({ text }: Part) => !THANKS.test(text) && /(?:\w+\W+){4}\w/.test(text);

/** Las frases que rechazan y las que dicen que el proceso sigue. Es un rechazo si hay de las primeras y no de las segundas. */
export function findRejection(parts: Part[]): { rejections: Part[]; against: Part[] } {
    const rejected = parts.map((part) => ({ part, strengths: strengthsIn(part) })).filter(({ strengths }) => strengths.length > 0);
    if (rejected.length === 0) return { rejections: [], against: [] };
    const isWeak = !rejected.some(({ strengths }) => strengths.includes("FIRM"));
    const rejections = rejected.map(({ part }) => part);
    // Que el puesto cerró, o que algo no avanzó "porque…", sin nada que suene a despedida, puede ser el comienzo de otra cosa
    const isUnclear = isWeak && !parts.some(isFarewell);
    const isUnexplained = (part: Part) => (rejections.includes(part) ? STALLED.test(part.text) && REASON.test(part.text) : saysSomething(part));
    return { rejections, against: parts.filter((part) => saysItGoesOn(part, isWeak) || (isUnclear && isUnexplained(part))) };
}
