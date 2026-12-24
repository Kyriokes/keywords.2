// De qué postulación es el mail de la empresa. Puro: propone, y el usuario confirma. No alcanza con el remitente,
// porque muchos mails salen de los servidores del ATS (idea de freehire, internal/application/mailmatch).
import { companyKey } from "@/lib/ingest/company";
import { fold, stripQuoted, withoutQuoteMarks, withoutRecipients } from "./replyText";

/**
 * Marcas de ATS que aparecen donde iría el nombre de la empresa ("Thank you for applying to Greenhouse!"). La lista
 * sale de freehire (`atsPseudoNames`, MIT, ver THIRD_PARTY_NOTICES.md); acá va con la forma de `companyKey`.
 */
const ATS_NAMES = [
    "greenhouse", "workday", "myworkday", "lever", "ashby", "smartrecruiters", "teamtailor", "recruitee", "icims", "gem",
    "eightfold", "rippling", "bamboohr", "wellfound", "workable", "jobvite", "taleo", "breezy", "breezyhr", "jazzhr", "comeet",
    "personio", "pinpoint", "freshteam", "zohorecruit", "manatal", "traffit", "phenom", "avature", "cornerstone", "successfactors",
    "bullhorn", "jobylon", "loxo", "neogov", "softgarden", "talentlyft", "trakstar", "applicantpro", "catsone", "crelate",
    "jobscore", "hireology",
];
/** Otras marcas que nombra cualquier mail: el pie con las redes, el link de la videollamada, los portales de acá. */
const PLATFORM_NAMES = ["linkedin", "facebook", "instagram", "youtube", "twitter", "google", "zoom", "calendly", "hiringroom", "bumeran", "computrabajo", "zonajobs", "pandape"];
const NOT_THE_EMPLOYER = new Set([...ATS_NAMES, ...PLATFORM_NAMES]);

/** Palabras comunes que también son nombres de empresas: en minúscula, o al empezar una frase, no dicen nada. */
const COMMON_WORDS = new Set(
    ("remote clear nova notion indeed linear square block target gap next open match wise monday slack box sage unity snap ripple " +
        "segment mercury front loom salud nube origen norte sur sol luna puente faro vision futuro global digital humano talento equipo " +
        "empresa consultora grupo delta alpha beta omega sigma prisma accion core edge spark pulse wave bridge scale shift bolt flex " +
        "flow hub lab labs link loop mind mode nest node orbit path peak pilot point port prime quest reach rise root scout signal " +
        "spring stack swift trust verge vista better bright compass faire guild gusto harvest headway instant later lattice modern " +
        "together toast banco apple oracle shell visa data cloud team work people energia agua tierra punto linea red plus smart simple")
        .split(" ")
);
/** Hasta este largo un nombre puede ser cualquier sigla o preposición. */
const SHORT_NAME = 3;

/** Lo que ponen los portales cuando la empresa no quiere decir quién es. */
const UNNAMED = new Set(["confidencial", "empresaconfidencial", "importanteempresa", "anonimo", "empresaanonima", "confidential"]);

/** La clave con la que se busca la empresa en el mail: sin forma societaria ni "Argentina". null si no dice quién es. */
function searchKey(company: string | null): string | null {
    const key = companyKey(company?.replace(/[\s,.(-]+argentina\)?\s*$/i, ""));
    if (!key || UNNAMED.has(key)) return null;
    return key.length > "argentina".length && key.endsWith("argentina") ? key.slice(0, -"argentina".length) : key;
}

const SENIORITY = new Set(["senior", "sr", "semi", "semisenior", "ssr", "junior", "jr", "lead", "staff", "trainee"]);

/** El título como lo nombraría un mail: sin paréntesis ni lo que sigue a un guion o una barra. */
function titleKeys(jobTitle: string): { exact: string | null; loose: string | null } {
    const core = jobTitle.replace(/\([^()]*\)/g, " ").split(/ [-–—|] |[|,/]/).find((part) => /\p{L}/u.test(part)) ?? "";
    const words = tokensOf(core).map((token) => token.word);
    // Una sola palabra ("Developer") aparece en cualquier mail
    const key = (list: string[]) => (list.length >= 2 ? list.join(" ") : null);
    return { exact: key(words), loose: key(words.filter((word) => !SENIORITY.has(word))) };
}

interface Token {
    word: string;
    /** Con mayúscula que no se explica por empezar la frase: parece un nombre. */
    isName: boolean;
    isCapitalized: boolean;
}

function tokensOf(text: string): Token[] {
    const tokens: Token[] = [];
    let end = 0;
    for (const { 0: raw, index } of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
        const between = text.slice(end, index);
        const startsSentence = tokens.length === 0 || /[.!?;:\n…]/.test(between);
        const isCapitalized = /^\p{Lu}/u.test(raw);
        tokens.push({ word: fold(raw), isCapitalized, isName: (isCapitalized && !startsSentence) || /^.+\p{Lu}/u.test(raw) });
        end = index + raw.length;
    }
    return tokens;
}

interface Span {
    key: string;
    start: number;
    end: number;
}

const MAX_SPAN_WORDS = 12;

/** Dónde aparece cada clave, con palabras completas. Una que está adentro de otra más larga no cuenta. */
function findSpans(tokens: Token[], keys: ReadonlySet<string>, separator: string): Span[] {
    const longest = Math.max(0, ...[...keys].map((key) => key.length));
    const spans: Span[] = [];
    let covered = 0;
    for (let start = 0; start < tokens.length; start++) {
        let joined = "";
        let best: Span | null = null;
        for (let end = start + 1; end <= tokens.length && end - start <= MAX_SPAN_WORDS; end++) {
            joined += (end - start > 1 ? separator : "") + tokens[end - 1].word;
            if (joined.length > longest) break;
            if (keys.has(joined)) best = { key: joined, start, end };
        }
        if (best && best.end > covered) {
            spans.push(best);
            covered = best.end;
        }
    }
    return spans;
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>()"']*|\bwww\.[^\s<>()"']*/gi;
const EMAIL_PATTERN = /[^\s@<>()[\]:;,"']{1,64}@([a-z0-9.-]{1,255})/gi;

interface Mentions {
    /** Empresas nombradas como tales. */
    clear: Set<string>;
    /** Empresas que pueden no serlo: una palabra común, la marca del ATS o solo el dominio del remitente. */
    doubtful: Set<string>;
    titles: Set<string>;
}

function findMentions(text: string, companies: ReadonlySet<string>, titles: ReadonlySet<string>): Mentions {
    const domains: string[] = [];
    const words = withoutRecipients(text)
        .replace(URL_PATTERN, " ")
        .replace(EMAIL_PATTERN, (_, domain: string) => {
            domains.push(domain);
            return " ";
        });
    const tokens = tokensOf(words);
    const clear = new Set<string>();
    const doubtful = new Set<string>();

    for (const { key, start, end } of findSpans(tokens, companies, "")) {
        const isCommon = key.length <= SHORT_NAME || COMMON_WORDS.has(key);
        // "Mercado Azul" al empezar una frase: la segunda mayúscula alcanza
        const isName = tokens[start].isName || tokens.slice(start + 1, end).some((token) => token.isCapitalized);
        (NOT_THE_EMPLOYER.has(key) || (isCommon && !isName) ? doubtful : clear).add(key);
    }
    for (const domain of new Set(domains)) {
        for (const label of fold(domain).split(".").slice(0, -1)) {
            for (const part of [label.replaceAll("-", ""), ...label.split("-")]) if (companies.has(part)) doubtful.add(part);
        }
    }
    return { clear, doubtful, titles: new Set(findSpans(tokens, titles, " ").map((span) => span.key)) };
}

export type MatchConfidence = "HIGH" | "LOW";

/**
 * A qué postulaciones puede corresponder el mail, primero la más segura. HIGH hay como mucho una: la única de la
 * empresa que nombra el mail o, si hay varias, la única cuyo puesto también nombra. Lo demás es LOW: dos de la misma
 * empresa, un nombre que puede ser otra cosa, solo el puesto, o algo que aparece recién en el hilo citado.
 */
export function matchReply(
    text: string,
    sent: { id: string; company: string | null; jobTitle: string }[]
): { id: string; confidence: MatchConfidence }[] {
    const applications = sent.map(({ id, company, jobTitle }) => ({ id, company: searchKey(company), title: titleKeys(jobTitle) }));
    const companies = new Set(applications.flatMap(({ company }) => company ?? []));
    const titles = new Set(applications.flatMap(({ title }) => [title.exact ?? [], title.loose ?? []].flat()));

    const search = (source: string) => {
        const mentions = findMentions(source, companies, titles);
        const named = (list: typeof applications) => {
            const exact = list.filter(({ title }) => title.exact && mentions.titles.has(title.exact));
            return exact.length > 0 ? exact : list.filter(({ title }) => title.loose && mentions.titles.has(title.loose));
        };
        const fromClear = applications.filter(({ company }) => company && mentions.clear.has(company));
        if (fromClear.length > 0) {
            const candidates = fromClear.length === 1 ? fromClear : named(fromClear);
            const sure = candidates.length === 1 ? candidates[0].id : null;
            return fromClear
                .map(({ id }) => ({ id, confidence: id === sure ? ("HIGH" as const) : ("LOW" as const) }))
                .sort((a, b) => Number(b.confidence === "HIGH") - Number(a.confidence === "HIGH"));
        }
        const byTitle = new Set(named(applications));
        return applications
            .filter((application) => byTitle.has(application) || (application.company && mentions.doubtful.has(application.company)))
            .map(({ id }) => ({ id, confidence: "LOW" as const }));
    };

    const found = search(stripQuoted(text));
    // El hilo citado lo escribió el usuario: sirve de pista, no de prueba
    return found.length > 0 ? found : search(withoutQuoteMarks(text)).map(({ id }) => ({ id, confidence: "LOW" }));
}
