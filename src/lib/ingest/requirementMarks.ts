/**
 * Las marcas de un renglón que dicen qué es obligatorio y qué es deseable ("Kafka is a plus", "excluyente"), y a qué
 * parte del renglón alcanza cada una. Funciones puras.
 *
 * Mostrar como deseable algo que el aviso exige es el peor error: una marca alcanza a lo mínimo que se puede leer sin
 * dudar, y lo demás queda con la clase de su sección.
 */
import { MAX_LABEL_LENGTH, plainWords, type SectionKind } from "./requirementLabels";

export type MarkKind = "required" | "preferred";

/** "Valoramos especialmente que tengas experiencia en:" */
const MAX_INTRO_WORDS = 14;

const GOOD_THING = "(?:plus|advantage|asset|bonus)";
/** Lo que puede seguir a una marca sin que la marca esté calificando a esa palabra ("preferred language", "asset management"). */
const FUNCTION_WORD = "(?:if|for|to|but|and|or|though|although|as|when|in|with|that|not|si|para|pero|y|e|o|aunque|en|con|como|que|no|positivamente|mucho)";
const NOT_A_MODIFIER = `(?!\\s+(?!${FUNCTION_WORD}(?!\\p{L}))[\\p{L}\\p{N}])`;

/** "Java developers of all levels are welcome" invita a quienes se postulan: no habla de Java. */
const NOT_PEOPLE = "(?<!\\b(?:candidates?|applicants?|applications?|developers?|engineers?|programmers?|juniors?|seniors?|people|levels?|backgrounds?|you)(?: [^.,;]{0,40})?)";

/** Hablan de lo que viene antes ("Kafka deseable") o, si abren la frase, de lo que sigue ("Deseable: Kafka"). */
const PREFERRED_ADJECTIVE = [
    "(?:nice|good|great)[- ]to[- ]haves?",
    `(?:would|will) be (?:an? )?(?:huge |big |strong |added |real )?(?:nice|great|good|ideal|helpful|beneficial|advantageous|preferred|desirable|${GOOD_THING}${NOT_A_MODIFIER})`,
    `(?<!just )(?<!only )(?:(?:is|are) )?an? (?:huge |big |strong |added |real |definite |major |nice )?${GOOD_THING}${NOT_A_MODIFIER}`,
    "(?:(?:is|are) )?(?:preferred|desirable|advantageous|optional)|extra points",
    "(?:not|isn['’]?t|aren['’]?t) (?:strictly |necessarily |a hard |a )?(?:required|mandatory|necessary|essential|must|requirement)",
    "(?:(?:es|son) )?(?:deseables?|opcional(?:es)?|valorables?)|puntos extra",
    "(?:(?:es|son|ser[aá]n?|ser[ií]an?|como) )?un (?:gran )?plus",
    "suma(?:n|r[aá]n?|r[ií]an?|mos)? (?:muchos )?puntos|sumar[ií]an?",
    "ser[ií]an? ideal(?:es)?|(?:es|ser[ií]a) una ventaja|un diferencial",
    "(?:no|sin) (?:es |son |ser |ser[aá]n? )?(?:un requisito )?(?:excluyentes?|obligatori[oa]s?|necesari[oa]s?|indispensables?|imprescindibles?|requerid[oa]s?)",
    "(?:(?:es|son|ser[aá]n?|ser[ií]an?) (?:muy |especialmente )?|muy )valorad[oa]s?|(?:(?:is|are|will be) (?:also |highly )?|highly )valued",
    `${NOT_PEOPLE}(?:is|are|will be|would be) (?:also |always |very |more than )?welcome(?! to(?!\\p{L}))|${NOT_PEOPLE}(?:also )?welcome(?=\\s*(?:[).,;]|$))`,
    // Sola entre paréntesis, o al empezar el renglón: "Redis (plus)", "Plus: Docker"
    "(?<=\\(\\s?)(?:plus|bonus)(?=\\s?\\))|^\\s*(?:plus|bonus)(?=\\s*:)",
].join("|");
/** Hablan siempre de lo que sigue. */
const PREFERRED_VERB = "se valora(?:n|r[aá]n?|r[ií]an?)?|valoramos|valoraremos|(?:plus|bonus(?: points?)?|suma|ideal) (?:if|si)(?: you)?|bonus points for";
/** Lo mismo, pero solo hasta la coma: "React, idealmente con Next.js, y Node.js". */
const PREFERRED_ADVERB =
    "preferably|ideally|idealmente|preferentemente|preferiblemente|de preferencia|no hacen? falta|" +
    "no (?:es|son) (?:un )?requisitos?(?! (?:excluyent|obligatori|indispensabl|imprescindibl|necesari))";
const REQUIRED_ADJECTIVE = [
    "(?:(?:es|son) )?(?:excluyentes?|imprescindibles?|indispensables?|obligatori[oa]s?|requerid[oa]s?|necesari[oa]s?)",
    "must[- ]haves?|(?:(?:is|are) )?an? (?:absolute )?must|(?:(?:is|are) )?(?:mandatory|essential)",
    // "No experience required" y "as required" no exigen nada
    "(?<!\\bno [^.,;]{0,40})(?<!\\b(?:as|if|when|where) )(?:(?:is|are) )?required",
].join("|");
const REQUIRED_VERB = "se requieren?|(?:se )?deben?|deber[aá]n?|ten[eé]s que|must(?! not)(?=\\s+\\p{L})";

const MARKS = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:(?<preferredAdverb>${PREFERRED_ADVERB})|(?<preferredVerb>${PREFERRED_VERB})|(?<preferredAdjective>${PREFERRED_ADJECTIVE})|` +
        `(?<requiredAdjective>${REQUIRED_ADJECTIVE})|(?<requiredVerb>${REQUIRED_VERB}))(?![\\p{L}\\p{N}])`,
    "giu"
);

interface Mark {
    kind: MarkKind;
    type: "adjective" | "verb" | "adverb";
    text: string;
    start: number;
    end: number;
}

function findMarks(sentence: string): Mark[] {
    return Array.from(sentence.matchAll(MARKS), (match) => {
        const [name] = Object.entries(match.groups!).find(([, text]) => text !== undefined)!;
        const kind = name.startsWith("required") ? "required" : "preferred";
        const type = name.endsWith("Verb") ? "verb" : name.endsWith("Adverb") ? "adverb" : "adjective";
        return { kind, type, text: match[0], start: match.index, end: match.index + match[0].length };
    });
}

/** Cuánto se mira a cada lado de una marca. */
const CONTEXT = 12;
const OPENS_CLAUSE = /(?:[,;:.([–—-]|(?<!\p{L})(?:y|e|o|and|or|but|pero))\s*$/iu;
const FOLLOWED_BY_MODIFIED = new RegExp(`^${NOT_A_MODIFIER.replace("(?!", "(?=")}`, "iu");
const NAMES_SOMETHING = /^\s*[:–—-]?\s*(?!(?:y|e|o|and|or|but|pero|positivamente|mucho)(?!\p{L}))[\p{L}\p{N}.]/iu;
/** Lo que puede ir antes de una marca sin nombrar nada: "It's nice to have Kafka", "También se valora Kafka". */
const NO_ITEM = /^[^\p{L}\p{N}]*(?:(?:it|it['’]s|its|this|that|also|además|también|es|is|would|be|esto|lo)(?!\p{L})[^\p{L}\p{N}]*){0,4}$/iu;
/** Lo que se pide con nombre propio: no es un ítem más de la lista que sigue. */
const DEMAND =
    "(?:strong|solid|proven|deep|proficien\\p{L}*|experience|knowledge|skills?|years?|fluen\\p{L}*|familiarity|exposure|understanding|command|hands[- ]on|need(?:s|ed)?|experiencia|expert\\p{L}*|conocimientos?|domin\\p{L}*|necesit\\p{L}*|manejo|s[oó]lid\\p{L}*|años?|excelente|avanzad\\p{L}*|\\d+\\+?)";
const DEMANDS = new RegExp(`(?<![\\p{L}\\p{N}])${DEMAND}(?!\\p{L})`, "giu");
/** "Experience with Kafka or RabbitMQ is a plus": lo que suma es la experiencia, con todo lo que nombra. */
const SUBJECT = /^\W*(?:any |some |prior |previous )?(?:experience|knowledge|familiarity|exposure|experiencia|conocimiento|manejo)(?!\p{L})/iu;
const SINGULAR_COPULA = /^(?:is|es|would be|will be|ser[aá]|ser[ií]a|sumar[ií]a|suma) ?/i;
const PLURAL_MARK = /^(?:are|aren['’]?t|son|ser[aá]n|ser[ií]an|suman|sumar[aá]n|sumar[ií]an|no son)(?!\p{L})|(?:haves|bles|tes|ios|ias|dos|das|nales)$/iu;
const PLURAL_COPULA = /(?<!\p{L})(?:are|son|ser[aá]n|ser[ií]an)\s*$/iu;

const HARD_SEPARATOR = /;|\s(?:[-–—/|·•]|but|pero|while|whereas|aunque|mientras)\s/gi;
const COMMA = /,/g;
const CONNECTOR = /\s(?:y|e|o|and|or|but|pero|con|with|&|\+)(?=\s)/gi;
const AND = /\s(?:y|e|o|and|or|&)(?=\s)/gi;
/** Lo que pide con todas las letras: de una frase que lo dice, una marca plural del final no puede llevarse todo. */
const FIRM_DEMAND = /(?<!\p{L})(?:need(?:s|ed)?|necesit\p{L}*|expert\p{L}*|domin(?:ar|as|es)|hands[- ]on)(?!\p{L})/iu;

/** "Python, Django y FastAPI (este último deseable)", "(los dos últimos deseables)". */
const LAST = /(?<!\p{L})(?:[uú]ltim[oa]s?|latter|last)(?!\p{L})/iu;
const COUNT = "one|two|three|four|dos|tres|cuatro|[1-4]";
const LAST_ITEMS = new RegExp(
    `^\\s*(?:(?:los|las|el|la|est[eao]s?|the|these)\\s+)?(?:(${COUNT})\\s+)?${LAST.source}(?:\\s+(${COUNT}))?(?:\\s+(?:is|are|es|son|ser[aá]n?|ser[ií]an?))?\\s*$`,
    "iu"
);
const COUNTS: Record<string, number> = { one: 1, two: 2, dos: 2, three: 3, tres: 3, four: 4, cuatro: 4 };
const ITEM_SEPARATOR = /,(?:\s+(?:y|e|o|and|or|&)(?=\s))?|;|\s(?:[-–—/|·•+&]|y|e|o|and|or)(?=\s)/gi;

const hasContent = (text: string) => /[\p{L}\p{N}]/u.test(text);
/** Dónde termina la última aparición; 0 si no hay. */
const afterLast = (text: string, separator: RegExp) => Array.from(text.matchAll(separator)).reduce((_, match) => match.index + match[0].length, 0);

/** Lo que está entre paréntesis es parte de su ítem: "AWS (EC2, S3) deseable". */
const maskGroups = (text: string) => text.replace(/\([^()]*\)/g, (group) => "_".repeat(group.length));

/** Dónde empiezan los últimos `count` ítems de una lista; null si no son menos que toda la lista. */
function lastItems(list: string, count: number): number | null {
    const starts = Array.from(maskGroups(list).matchAll(ITEM_SEPARATOR), (match) => match.index + match[0].length);
    return count > 0 && count <= starts.length ? starts[starts.length - count] : null;
}

/** En un grupo con varios pedidos ("conocimientos de React y conocimientos de Docker"), dónde empieza el último. */
function lastDemandIn(group: string): number {
    const starts = [0, ...Array.from(group.matchAll(AND), (match) => match.index + match[0].length)];
    let demandedAfter: number | null = null;
    for (let i = starts.length - 1; i >= 0; i--) {
        const part = group.slice(starts[i], starts[i + 1] ?? group.length);
        const demandEnd = afterLast(part, DEMANDS);
        if (demandEnd === 0) continue;
        // Si el pedido encabeza su parte ("conocimientos de Docker"), lo de antes es de otro; si la cierra ("Docker
        // skills"), solo cuando antes hay otro pedido
        if (demandedAfter !== null) return demandedAfter;
        if (hasContent(part.slice(demandEnd))) return starts[i];
        demandedAfter = starts[i];
    }
    return 0;
}

/**
 * De lo que hay antes de una marca, desde dónde alcanza la marca; `before.length` si no se sabe a qué. `demanded`: la
 * oración ya venía diciendo que lo de antes es obligatorio.
 */
function reachBackwards(before: string, mark: Mark, demanded: boolean): number {
    const plural = PLURAL_MARK.test(mark.text) || PLURAL_COPULA.test(before);
    // Los separadores del final ("Firebase, nice to have", "GraphQL (nice to have)") no separan nada
    let length = before.length;
    while (length > 0 && !/[\p{L}\p{N}+#).]/u.test(before[length - 1])) length--;
    const body = before.slice(0, length);

    const tail = afterLast(body, /[(,;–—]/g);
    const last = LAST.test(body.slice(tail)) ? LAST_ITEMS.exec(body.slice(tail)) : null;
    if (last) {
        const word = (last[1] ?? last[2])?.toLowerCase();
        const count = word ? COUNTS[word] ?? Number(word) : plural ? 0 : 1;
        return lastItems(body.slice(0, Math.max(tail - 1, 0)).trimEnd(), count) ?? before.length;
    }
    if (plural && LAST.test(body.slice(tail))) return before.length;

    const paren = body.lastIndexOf("(");
    // Lo que está adentro del paréntesis no habla de lo de afuera
    let start = paren > body.lastIndexOf(")") ? paren + 1 : 0;
    const masked = maskGroups(body);
    start = Math.max(start, afterLast(masked, HARD_SEPARATOR));
    const lastGroup = Math.max(start, afterLast(masked, COMMA));
    const group = masked.slice(lastGroup);
    const demands = group.match(DEMANDS)?.length ?? 0;

    if (plural) {
        if (demanded || FIRM_DEMAND.test(group)) {
            // Solo el último grupo; si la exigencia está en el mismo grupo, su último ítem
            const from = lastGroup > 0 && !FIRM_DEMAND.test(group) ? lastDemandIn(group) : afterLast(group, CONNECTOR);
            return lastGroup + from > 0 ? lastGroup + from : before.length;
        }
        // El plural puede ser de una sola cosa: "conocimientos de Docker deseables", "certificaciones deseables"
        const ownPlural = !/\s(?:y|e|o|and|or|&)\s/i.test(group) && /(?<!\p{L})\p{Ll}+s$/u.test(group.replace(PLURAL_COPULA, "").trimEnd());
        if (demands > 0) return lastGroup + lastDemandIn(group);
        if (ownPlural) return lastGroup;
        // Hacia atrás, mientras sean ítems sueltos: "Strong Java skills, Docker and Helm are a plus" no llega a Java
        const earlier = masked.slice(start, lastGroup);
        // "Java and SQL, Docker and Kafka are a plus": lo de antes ya era una lista completa
        if (afterLast(earlier, AND) > 0) return lastGroup;
        const lastDemand = afterLast(earlier, DEMANDS);
        if (lastDemand === 0) return start;
        const comma = earlier.indexOf(",", lastDemand);
        return comma < 0 ? lastGroup : start + comma + 1;
    }
    if (demands === 1 && SUBJECT.test(group) && (SINGULAR_COPULA.test(mark.text) || /(?<!\p{L})(?:is|es)\s*$/iu.test(before))) return lastGroup;
    return lastGroup + afterLast(group, CONNECTOR);
}

const BUT = "(?<!\\p{L})(?:but|pero)(?!\\p{L})";
// Dónde deja de alcanzar una marca que habla de lo que sigue: con dos puntos ("Deseable: Docker, Kafka"), al empezar
// el renglón ("Se valora Docker, Kafka, experiencia en Java") y en el medio ("Java, idealmente Kafka, SQL")
const LIST_END = new RegExp(BUT, "iu");
const OPENING_END = new RegExp(`;|${BUT}|,(?=\\s*(?:(?:y|and|with|con)\\s+)?(?:with|con|${DEMAND})(?!\\p{L}))`, "iu");
const MIDDLE_END = new RegExp(`[,;]|${BUT}`, "iu");

interface OpenMark {
    kind: MarkKind;
    /** Lo que la cierra; null si llega hasta la próxima marca. */
    end: RegExp | null;
}

function openMark(mark: Mark, atStart: boolean, before: string, after: string): OpenMark {
    if (before.trimEnd().endsWith("(")) return { kind: mark.kind, end: /\)/ };
    // Contar de más como obligatorio es el lado seguro
    if (mark.kind === "required") return { kind: mark.kind, end: null };
    if (/^\s*:/.test(after)) return { kind: mark.kind, end: LIST_END };
    return { kind: mark.kind, end: atStart && mark.type !== "adverb" ? OPENING_END : MIDDLE_END };
}

/** Reparte una frase de una sección (`inherited`) según sus marcas: "Java, se valora Kotlin" es Java de la sección y Kotlin deseable. */
export function splitByMarks(sentence: string, inherited: SectionKind, emit: (kind: SectionKind, text: string) => void) {
    // La marca que está hablando de lo que sigue, si hay
    let open: OpenMark | null = null;
    let position = 0;
    const unmarked = (text: string) => {
        if (!open) return emit(inherited, text);
        // "Ideally, some Kotlin": la coma pegada a la marca no la cierra
        const skip = /^\s*,?/.exec(text)![0].length;
        const end = open.end ? text.slice(skip).search(open.end) : -1;
        if (end < 0) return emit(open.kind, text);
        emit(open.kind, text.slice(0, skip + end));
        emit(inherited, text.slice(skip + end));
        open = null;
    };
    for (const mark of findMarks(sentence)) {
        const before = sentence.slice(position, mark.start);
        const after = sentence.slice(mark.end, mark.end + CONTEXT);
        const atStart = position === 0 && NO_ITEM.test(before);
        const namesNext = NAMES_SOMETHING.test(after) || (atStart && hasContent(after));
        const leads = namesNext && (mark.type !== "adjective" || atStart || OPENS_CLAUSE.test(sentence.slice(Math.max(0, mark.start - CONTEXT), mark.start)));

        // "Our preferred language is Java": describe a la palabra que sigue, no marca nada
        if (!leads && mark.kind === "preferred" && FOLLOWED_BY_MODIFIED.test(after)) continue;
        if (leads) {
            // "Python must be your main language": lo obligatorio también es lo que está justo antes
            const from = mark.kind === "required" && mark.type === "verb" ? reachBackwards(before, mark, false) : before.length;
            unmarked(before.slice(0, from));
            if (from < before.length) emit(mark.kind, before.slice(from));
            open = openMark(mark, atStart, before, after);
        } else {
            const from = reachBackwards(before, mark, mark.kind === "preferred" && (open as OpenMark | null)?.kind === "required");
            if (from > 0) unmarked(before.slice(0, from));
            emit(mark.kind, before.slice(from));
            open = null;
        }
        position = mark.end;
    }
    unmarked(sentence.slice(position));
}

/** Lo que tiene una oración que cuenta algo ("You will need…", "Trabajamos con…", "Mínimo 3 años") y no un ítem de una lista. */
const STATEMENT =
    /^\W*(?:el|la|los|las|en|the|an?|in)\s|(?<![\p{L}\p{N}])(?:i|we|you|your|our|us|they|this|is|are|will|has|should|need|looking|minimum|at least|\p{L}{2,}(?:amos|emos|imos|rás)|nuestr[oa]s?|es|son|est[aá]n?|ten[eé]s|tienes|vas|tu|tus|te|se|m[ií]nimo|al menos|m[aá]s de|\d+\+? (?:years?|años?))(?![\p{L}\p{N}])/iu;
const MAX_ITEM_WORDS = 6;
const MAX_ITEM_WORDS_WITH_PERIOD = 5;

/** true si el renglón se lee como una oración y no como un ítem suelto ("Docker", "Conocimientos de Redis"). Las marcas no cuentan. */
export function isStatement(sentence: string): boolean {
    const text = sentence.replace(MARKS, " ");
    const words = plainWords(text).length;
    return STATEMENT.test(text) || words > (/\.\s*$/.test(text) ? MAX_ITEM_WORDS_WITH_PERIOD : MAX_ITEM_WORDS);
}

/** Una frase que termina en dos puntos y lleva una sola clase de marca presenta la lista que sigue: "Valoramos que conozcas:". */
export function introKind(intro: string): MarkKind | "mixed" | null {
    if (intro.length > MAX_LABEL_LENGTH || plainWords(intro).length > MAX_INTRO_WORDS) return null;
    const kinds = Array.from(new Set(findMarks(intro).map((mark) => mark.kind)));
    // "Requisitos del equipo web y deseables:" presenta las dos cosas
    if (kinds.length === 2 || (kinds[0] === "preferred" && /(?<!\p{L})(?:requirements?|requisitos?|requerimientos?)(?!\p{L})/iu.test(intro))) return "mixed";
    return kinds[0] ?? null;
}

/** true si la frase exige algo sin ser un encabezado: "Se requiere experiencia en Java". */
export const startsRequiring = (sentence: string) => /^\W*se requieren?\s/i.test(sentence);
