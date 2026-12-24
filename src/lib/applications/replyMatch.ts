// De qué postulación es el mail de la empresa. Puro: propone, y el usuario confirma. No alcanza con el remitente,
// porque muchos mails salen de los servidores del ATS (idea de freehire, internal/application/mailmatch).
import { companyKey } from "@/lib/ingest/company";
import { fold, stripQuoted, withoutQuoteMarks, withoutRecipients, WRAPPED_LINE } from "./replyText";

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
const PLATFORM_NAMES = [
    "linkedin", "facebook", "instagram", "youtube", "twitter", "google", "microsoft", "github", "slack", "zoom", "calendly", "hiringroom",
    "bumeran", "computrabajo", "zonajobs", "pandape", "indeed", "notion",
];
const PLATFORMS = new Set([...ATS_NAMES, ...PLATFORM_NAMES]);
/** Las que publican avisos de otros: "Backend Developer en LinkedIn" no dice que el puesto sea ahí. */
const JOB_BOARDS = new Set([...ATS_NAMES, "linkedin", "facebook", "hiringroom", "bumeran", "computrabajo", "zonajobs", "pandape", "indeed"]);
/** "Por Zoom", "tu GitHub", "Microsoft Teams": se nombra la herramienta. */
const TOOL_BEFORE = /(?:^| )(?:por|via|en|on|over|through|using|by|tu|your|su|de|del|canal|link)$/;
const TOOL_AFTER = new Set(["teams", "meet", "calendar", "drive", "docs", "forms", "form", "hangouts", "link"]);

/** Lo que va antes de una empresa que no es la que escribe: donde trabajó el usuario, o un cliente. */
const SOMEONE_ELSE = new RegExp(
    `(?:^| )(?:${[
        "(?:experiencia|trayectoria|(?:tu|su) (?:paso|etapa|tiempo|trabajo|puesto|rol)) (?:\\w+ )?(?:en|por|con)",
        "(?:trabajaste|trabajabas|trabajas|trabajado|estuviste|estabas|estas) (?:\\w+ )?(?:en|para|con)",
        "(?:pasaste|pasado) por|fuiste (?:\\w+ ){1,3}en",
        "(?:cv|curriculum|resume|perfil|profile|documento|document|archivo|file) (?:en|on|in)",
        "(?:experience|background|worked|been|your (?:time|work|role)) (?:\\w+ )?(?:at|with|for|in)",
    ].join("|")})(?: (?:la|el|the))?$` +
        // Una lista: "clientes como Acme, Globex y Hooli"
        "|(?:^| )(?:clientes?|empresas?|companias|marcas|clients?|customers?|companies|brands) (?:como|de la talla de|tales como|like|such as|including)(?: |$)"
);
/** "Jefa de Personal", "el área de Personal": es el sector, no la empresa. */
const DEPARTMENT = /(?:^| )(?:jef[ae]|gerent[ae]|gerencia|responsable|encargad[oa]|area|departamento|direccion|oficina|sector|administracion) de$/;
/** Cuántas palabras hacia atrás se miran. */
const CONTEXT_WORDS = 10;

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
    isCapitalized: boolean;
    /** Con una mayúscula que no se explica por empezar la oración: parece un nombre. */
    isName: boolean;
    /** En qué oración está. */
    sentence: number;
}

/** Los renglones de una firma: "Acme", "Talento | Acme". Con puntuación, "Claro!" puede ser una respuesta. */
const MAX_SIGNATURE_WORDS = 6;
const SMALL_WORDS = /^(?:de|del|la|las|los|el|y|e|at|of|the|and|for|en|a|an|with|con)$/i;

function tokensOf(text: string): Token[] {
    const tokens: Token[] = [];
    let sentence = 0;
    let previousLength = 0;
    for (const line of text.split("\n")) {
        const words = [...line.matchAll(/[\p{L}\p{N}\p{M}]+/gu)];
        const isAllCapitalized = words.every(([word]) => !/^\p{Ll}/u.test(word) || SMALL_WORDS.test(word));
        const isSignature = tokens.length > 0 && isAllCapitalized && words.length <= MAX_SIGNATURE_WORDS && !/[.,!?¡¿:;]/.test(line);
        // En un asunto con cada palabra en mayúscula, o en un texto que grita, una mayúscula no dice nada
        const saysNothing = !isSignature && words.length > 2 && (/^(?:asunto|subject)\b/i.test(line) ? isAllCapitalized : line === line.toUpperCase());
        let end = 0;
        words.forEach(({ 0: raw, index }, position) => {
            const startsSentence = position === 0 ? previousLength < WRAPPED_LINE : /[.!?;:…¡¿]/.test(line.slice(end, index));
            if (startsSentence) sentence++;
            const isCapitalized = !saysNothing && /^\p{Lu}/u.test(raw);
            // "MercadoAzul" es un nombre en cualquier lado
            const isName = /\p{Ll}\p{Lu}/u.test(raw) || (isCapitalized && (isSignature || !startsSentence));
            tokens.push({ word: fold(raw), isCapitalized, isName, sentence });
            end = index + raw.length;
        });
        previousLength = line.length;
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
    /** Empresas nombradas como quien escribe. */
    clear: Set<string>;
    /** Plataformas nombradas como si fueran la empresa: cuentan solo si el mail también nombra el puesto. */
    platforms: Set<string>;
    /** Empresas que pueden no serlo: una palabra común, una herramienta, un cliente o solo el dominio del remitente. */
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
    const mentions: Mentions = { clear: new Set(), platforms: new Set(), doubtful: new Set(), titles: new Set() };

    for (const { key, start, end } of findSpans(tokens, companies, "")) {
        const { sentence } = tokens[start];
        const before = tokens.slice(Math.max(0, start - CONTEXT_WORDS), start).filter((token) => token.sentence === sentence).map(({ word }) => word).join(" ");
        // "Mercado Azul" al empezar una oración: la segunda mayúscula alcanza
        const isName = tokens[start].isName || tokens.slice(start + 1, end).some((token) => token.isCapitalized);
        // "Backend Developer en Google" nombra la empresa; "nos vemos en Google Meet", la herramienta
        const isJobThere = before.endsWith(" en") && !JOB_BOARDS.has(key) && [...titles].some((title) => before.endsWith(`${title} en`));
        if (!isName || SOMEONE_ELSE.test(before) || (key === "personal" && DEPARTMENT.test(before))) mentions.doubtful.add(key);
        else if (!PLATFORMS.has(key)) mentions.clear.add(key);
        else ((TOOL_BEFORE.test(before) && !isJobThere) || TOOL_AFTER.has(tokens[end]?.word) ? mentions.doubtful : mentions.platforms).add(key);
    }
    for (const domain of new Set(domains)) {
        for (const label of fold(domain).split(".").slice(0, -1)) {
            for (const part of [label.replaceAll("-", ""), ...label.split("-")]) if (companies.has(part)) mentions.doubtful.add(part);
        }
    }
    for (const { key } of findSpans(tokens, titles, " ")) mentions.titles.add(key);
    return mentions;
}

export type MatchConfidence = "HIGH" | "LOW";

/**
 * A qué postulaciones puede corresponder el mail, primero la más segura. HIGH hay como mucho una: la única de la
 * empresa que nombra el mail o, si hay varias, la única cuyo puesto también nombra. Lo demás es LOW: dos de la misma
 * empresa, un nombre que puede ser otra cosa, solo el puesto, la empresa de una con el puesto de otra, o algo que
 * aparece recién en el hilo citado.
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
        const hasTitle = (key: string | null) => key !== null && mentions.titles.has(key);
        const named = (list: typeof applications) => {
            const exact = list.filter(({ title }) => hasTitle(title.exact));
            return exact.length > 0 ? exact : list.filter(({ title }) => hasTitle(title.loose));
        };
        const byTitle = named(applications);
        const byCompany = applications.filter(
            ({ company, title }) =>
                company && (mentions.clear.has(company) || (mentions.platforms.has(company) && (hasTitle(title.exact) || hasTitle(title.loose))))
        );
        if (byCompany.length > 0) {
            const both = named(byCompany);
            const candidates = both.length > 0 ? both : byTitle.length === 0 ? byCompany : [];
            const sure = candidates.length === 1 ? candidates[0].id : null;
            // El puesto es el de otra empresa: puede ser cualquiera de las dos
            const others = both.length === 0 ? byTitle : [];
            return [...byCompany, ...others]
                .map(({ id }) => ({ id, confidence: id === sure ? ("HIGH" as const) : ("LOW" as const) }))
                .sort((a, b) => Number(b.confidence === "HIGH") - Number(a.confidence === "HIGH"));
        }
        const possible = new Set(byTitle);
        return applications
            .filter((application) => possible.has(application) || (application.company && (mentions.doubtful.has(application.company) || mentions.platforms.has(application.company))))
            .map(({ id }) => ({ id, confidence: "LOW" as const }));
    };

    const found = search(stripQuoted(text));
    // El hilo citado lo escribió el usuario: sirve de pista, no de prueba
    return found.length > 0 ? found : search(withoutQuoteMarks(text)).map(({ id }) => ({ id, confidence: "LOW" }));
}
