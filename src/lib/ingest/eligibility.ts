/**
 * Filtros que descartan ofertas a las que no tiene sentido postular: ubicación fuera de la región,
 * ciudadanía, permisos de trabajo, mudanza, modalidad, liderazgo, años de experiencia de más, otro
 * idioma, "talent pools", tareas para entrenar IA, sueldo publicado por debajo del mínimo y frases
 * que el usuario pidió evitar. Funciones puras: se testean con fragmentos reales de ofertas.
 */

import { detectAdLanguage, type AdLanguage } from "@/lib/applications/language";
import { SENIORITY_LABELS, type Seniority } from "@/lib/positions/rules";

export const WORK_MODES = ["REMOTE", "REMOTE_US_HOURS", "HYBRID", "ONSITE"] as const;
export type WorkMode = typeof WORK_MODES[number];

export const WORK_MODE_LABELS: Record<WorkMode, string> = {
    REMOTE: "Remoto desde Argentina",
    REMOTE_US_HOURS: "Remoto con horario de EE.UU.",
    HYBRID: "Híbrido en Buenos Aires",
    ONSITE: "Presencial en Buenos Aires",
};

export const DEFAULT_WORK_MODES: WorkMode[] = ["REMOTE", "REMOTE_US_HOURS", "HYBRID"];

export const SENIORITY_POLICIES = ["FLEXIBLE", "JUNIOR_ONLY", "ANY"] as const;
export type SeniorityPolicy = typeof SENIORITY_POLICIES[number];

export const SENIORITY_POLICY_LABELS: Record<SeniorityPolicy, string> = {
    FLEXIBLE: "Jr y SSr; Senior si piden hasta 5 años y el match es alto",
    JUNIOR_ONLY: "Solo Trainee, Jr y SSr (hasta 3 años)",
    ANY: "Cualquier nivel menos liderazgo",
};

/** Años pedidos a partir de los cuales se descarta la oferta, según la política. */
const MAX_YEARS: Record<SeniorityPolicy, number> = { FLEXIBLE: 5, JUNIOR_ONLY: 3, ANY: Infinity };
/** Match mínimo con el CV para un Senior con la política flexible. */
export const SENIOR_MIN_SCORE = 60;
/** Más años que esto no es un requisito sino la antigüedad de la empresa ("25 years of experience in the market"). */
const MAX_PLAUSIBLE_YEARS = 15;

/** Portales que solo publican trabajos remotos. */
const REMOTE_ONLY_SOURCES = new Set(["remotive", "remoteok", "himalayas", "jobicy"]);

export interface OfferForEligibility {
    source: string;
    title: string;
    location: string | null;
    description: string;
    /** Nivel según el título (clasificador); null si el título no lo dice. */
    seniority: Seniority | null;
    /** Nivel que informa el portal (Himalayas lo manda), para cuando el título no lo dice. */
    seniorityHint?: Seniority | null;
    /** Modalidad que informa el portal sin ser confiable, para cuando el título, el lugar y el texto no la dicen. */
    workModeHint?: WorkMode | null;
    /** Puesto según el clasificador ("AI/ML Engineer"), si se conoce. */
    roleName?: string | null;
    /** Sueldo mínimo publicado en USD por mes, si se conoce. */
    salaryUsdMonthly?: number | null;
    /** Máximo del rango publicado en USD por mes, si se conoce. */
    salaryMaxUsdMonthly?: number | null;
}

export interface EligibilityRules {
    workModes: WorkMode[];
    seniorityPolicy: SeniorityPolicy;
    minScore: number;
    /** Sueldo (USD por mes) que tiene que superar una oferta para aceptar mudarse; null = nunca. */
    minRelocationSalaryUsd: number | null;
    /** Sueldo mínimo (USD por mes): una oferta que publica menos se descarta; null = no mirar el sueldo. */
    minSalaryUsdMonthly?: number | null;
    /** Frases que descartan la oferta si aparecen en el título o la descripción (preferencias del usuario). */
    avoidPhrases?: string[];
}

export interface Eligibility {
    /** Motivos para descartar la oferta; vacío si sirve. */
    blockers: string[];
    /** Match mínimo con el CV que tiene que tener (a los Senior se les pide más). */
    minScore: number;
    workMode: WorkMode | null;
    yearsRequired: number | null;
    /** Nivel que se usó: el del título, el del portal o el deducido de la descripción. */
    seniority: Seniority | null;
    /** Idioma del aviso. */
    language: AdLanguage;
    /** Avisos que no bloquean pero conviene saber antes de postular; frenan la aprobación automática. */
    warnings: string[];
    /** Resumen corto para las notas de la oferta, como "Remoto · Senior · pide 4 años". */
    summary: string;
}

const normalize = (text: string) => text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/** Lo mismo sin pasar a minúsculas, para cuando la mayúscula dice algo. */
const stripAccents = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// Lugares donde el candidato puede trabajar: Argentina, la región o cualquier lado
const ALLOWED_PLACES =
    /\b(argentina|buenos aires|caba|capital federal|gba|amba|latam|latin america|latinoamerica|south america|sudamerica|americas|worldwide|anywhere|global|any country|everywhere)\b/;
const BUENOS_AIRES =
    /\b(buenos aires|caba|capital federal|gba|amba|palermo|microcentro|puerto madero|belgrano|nunez|vicente lopez|olivos|san isidro|martinez)\b/;
/** Regiones o países que en el título señalan que la búsqueda es solo para ahí. */
const TITLE_REGION =
    /\b(europe|european|emea|eu|uk|united kingdom|us only|usa only|us-only|united states|canada|india|apac|asia|australia|germany|poland|portugal|spain|españa|mexico|méxico|brazil|brasil|colombia|chile|peru|perú)\b/i;

const HYBRID = /\b(hybrid|hibrid[oa])\b/;
const ONSITE = /\b(on-?site|presencial|in-office)\b/;
const REMOTE = /\b(remote|remot[oa]|teletrabajo|work from home|home office)\b/;
// Solo con pista del portal (Bumeran marca "Presencial" por defecto): así las demás fuentes no cambian
const HINTED_HYBRID = /\b(modalidad(?: de trabajo)?:? mixta|(?<!\b(?:equipos?|grupos?) de )(esquema|trabajo|formato) mixto)\b/;
const HINTED_REMOTE = /\b(home-?office|(trabajo|trabajar|modalidad|puestos?|tareas?) a distancia|100\s?% a distancia)\b/;
/** Cómo se nombra el trabajo remoto detrás de una negación. */
const REMOTE_TERM = "(?:home-? ?office|remot[oae]|teletrabajo|a distancia)";
/** Lo que puede ir entre el "no" y lo negado: "no se ofrece la posibilidad de home office". Cualquier otra palabra corta. */
const NEGATION_FILLER =
    "(?:se|es|hay|existe|ofrece|ofrecemos|brinda|brindamos|cuenta|contamos|tiene|tenemos|permite|aplica|" +
    "realiza|realizamos|contempla|contemplamos|admite|esta|disponible|un|una|el|la|los|las|de|con|en|del|al|" +
    "posibilidad(?:es)?|opcion(?:es)?|modalidad|esquema|beneficio|dias?|trabajo|trabaja|puesto|posicion|100 ?%|totalmente)";
/**
 * "Sin home office", "no es un puesto remoto", "sin home office ni trabajo remoto". No cruza una coma, un punto ni un
 * salto de línea. También "home office: no" (si no sigue nada más) y "home office no disponible".
 */
const NEGATED_REMOTE = new RegExp(
    `\\b(?:sin|no) (?:${NEGATION_FILLER} ){0,6}${REMOTE_TERM}\\b(?: (?:ni|o) (?:${NEGATION_FILLER} ){0,6}${REMOTE_TERM}\\b){0,3}` +
        `|\\b${REMOTE_TERM}(?: ?: ?no(?= ?(?:[.,;)\\n]|$))| no (?:esta )?disponible\\b)`,
    "g"
);
/** Lo que se cursa a distancia no dice cómo se trabaja: "capacitación 100% a distancia", "carrera (modalidad a distancia)". */
const REMOTE_STUDIES =
    /\b(?:capacitacion(?:es)?|carreras?|cursadas?|cursos?|educacion|estudios?|formacion|tecnicaturas?|licenciaturas?|diplomaturas?|posgrados?)(?: (?:(?:en|de|con) )?(?:modalidad )?(?:100 ?% )?|(?: [a-z]+){0,4} \((?:modalidad )?(?:100 ?% )?)a distancia\b/g;
const MODE_WORDS = /\b(remote|remot[oa]|fully|hybrid|hibrid[oa]|on-?site|presencial|in-office|office|work from home|wfh)\b/g;
const US_HOURS =
    /\b(est|edt|pst|pdt|cst|cdt)\b[^.\n]{0,20}\b(hours?|time|timezone|business)\b|\b(eastern|pacific|central|mountain) (standard )?time\b|\bu\.?s\.? (business |working )?(hours|time ?zones?)\b/;

const CITIZENSHIP =
    /\b(us|u\.s\.|united states|american|eu|uk|canadian) citizens?(hip)?\b|\bcitizenship (is )?required\b|\bgreen card\b|\bsecurity clearance\b|\bclearance (is )?required\b|\bciudadania (europea|espanola|italiana|estadounidense|comunitaria)\b/;
const RELOCATION =
    /\bwilling(ness)? to relocate\b|\brelocation (is )?required\b|\bmust (be willing to )?relocate\b|\bable to relocate\b|\bdisponibilidad (para|de) (mudarse|mudanza|relocalizarse|reubicarse|radicarse)\b/;

// Se buscan en el texto original (sin normalizar) para mostrar el lugar tal como está escrito
const RESIDENCY = [
    /\b(?:must|should|need to|required to|have to|has to)\s+(?:be\s+)?(?:currently\s+)?(?:reside|residing|live|living|based|located|resident)\s+(?:in|within)\s+(?:the\s+)?([^.;:\n()]{2,40})/i,
    /\bonly (?:open to|accepting|hiring) (?:candidates|applicants|people) (?:based|located|residing|living) in\s+(?:the\s+)?([^.;:\n()]{2,40})/i,
    /\b(?:debe|deber[aá]s?|excluyente)\s+(?:residir|vivir|estar radicad[oa])\s+en\s+([^.;:\n()]{2,40})/i,
];
const WORK_AUTHORIZATION = /\b(?:authori[sz]ed|eligible|permitted|legally able)\s+to\s+work\s+in\s+(?:the\s+)?([^.;:\n()]{2,30})/i;

// En el título alcanza la palabra; en la descripción, solo frases que no sean "paid and unpaid leave"
const UNPAID_TITLE = /\b(unpaid|no remunerad[ao]s?|ad honorem|volunteer|voluntari[oa]|voluntariado)\b/;
const UNPAID_BODY =
    /\b(unpaid (internship|position|role)|this (is an? )?unpaid|pasantia no remunerada|no remunerad[ao]|ad honorem|volunteer (position|role|opportunity|basis|work|developer|engineer)|this is an? volunteer|unpaid volunteer|voluntariado|puesto voluntario|trabajo voluntario)\b/;
/** Trabajos de tareas para entrenar o evaluar modelos de IA (tipo Remotasks), no puestos de desarrollo. */
const AI_TASKS = /\b(coding tasks?|ai (coding |training |evaluation )?tasks?|ai trainer|ai training|ai tutor|data annotation|annotator|rlhf)\b|\btareas\b.*\b(ia|ai)\b/;
/** Lo mismo cuando el título parece normal y el cuerpo cuenta que se cobra por tarea. */
const AI_TASKS_BODY = /\b(paid per task|pay(ment)? per task|per[- ]task (basis|pay|payment|rate)|coding tasks for ai|ai evaluation tasks?)\b/;
/** Entrenar modelos o etiquetar datos también lo delata, salvo en un puesto de IA/ML: ahí es el trabajo de todos los días. */
const AI_TRAINING_BODY = /\b(train(ing)? (ai|llm|language) models?|rlhf|data (annotation|labeling|labelling))\b/;
const AI_ML_ROLE =
    /\b(ai|ia|ml|llm|nlp|genai|mlops|machine learning|deep learning|computer vision|data scien(ce|tist)|inteligencia artificial|aprendizaje automatico)\b/;
/**
 * Lo mismo en el título, sin "AI" o "IA" sueltas: los avisos tipo Remotasks las ponen en cualquier título ("Python
 * Developer - AI", "Coding Expert for AI"). Sí cuentan cuando nombran el puesto ("AI Engineer").
 */
const AI_ML_TITLE =
    /\b(ml|llm|nlp|genai|mlops|machine learning|deep learning|computer vision|data scien(ce|tist)|inteligencia artificial|aprendizaje automatico|(ai|ia) (engineer|researcher|scientist))\b/;
/** Convocatorias sin una vacante concreta: se guarda el CV "para más adelante". */
const NOT_A_JOB =
    /\b(talent pool|talent community|always recruiting|evergreen (role|posting|requisition|position)|general application|open application|spontaneous application|banco de talentos?|base de talentos?|pool de talentos?|comunidad de talento|candidatura espontanea|postulacion espontanea)\b/;

const LEADERSHIP = /\b(lead|leader|lider|principal|staff|manager|head|director|architect|arquitect[oa]|vp|chief|cto|gerente|jef[ea])\b/;

// Nivel escrito como número o letra en el título: "Software Engineer 4", "Engineer III", "L5"
const ROLE_WORD = "(?:engineer|developer|desarrollador[a]?|programmer|programador[a]?|swe|sde)";
const TITLE_LEVEL_SENIOR = new RegExp(`\\b${ROLE_WORD}\\s*(?:iii|iv|v|3|4|5)\\b|\\b[el][4-7]\\b`);
const TITLE_LEVEL_SEMI = new RegExp(`\\b${ROLE_WORD}\\s*(?:ii|2)\\b|\\b[el]3\\b`);
// En la descripción se mira solo el comienzo, donde se presenta el puesto
const DESCRIPTION_HEAD = 600;
const SENIOR_ROLE = /\bsenior\s+(?:[a-z.+#/-]+\s+){0,3}?(?:engineer|developer|desarrollador[a]?|programmer|programador[a]?|ingenier[oa])\b/;
const JUNIOR_WORDS = /\b(junior|jr\.?|entry[- ]level|recien graduad[oa]s?|trainee|sin experiencia|no (prior )?experience (required|needed))\b/;
const MID_WORDS = /\b(semi ?senior|ssr|mid[- ]level|intermedio)\b/;

// Idiomas que una oferta puede exigir y en los que el usuario no trabaja; se buscan en el texto normalizado
const REQUIRED_LANGUAGES: [RegExp, string][] = [
    [/\b(german|deutsch|aleman)\b/, "alemán"],
    [/\b(french|frances)\b/, "francés"],
    [/\b(italian|italiano)\b/, "italiano"],
    [/\b(portuguese|portugues)\b/, "portugués"],
    [/\b(russian|ruso)\b/, "ruso"],
    [/\b(dutch|neerlandes|holandes)\b/, "neerlandés"],
    [/\b(polish|polaco)\b/, "polaco"],
    [/\b(greek|griego)\b/, "griego"],
    [/\b(japanese|japones)\b/, "japonés"],
    [/\b(chinese|mandarin|chino)\b/, "chino"],
    [/\b(arabic|arabe)\b/, "árabe"],
    [/\b(hebrew|hebreo)\b/, "hebreo"],
    [/\b(turkish|turco)\b/, "turco"],
    [/\b(swedish|sueco)\b/, "sueco"],
    [/\b(norwegian|noruego)\b/, "noruego"],
    [/\b(danish|danes)\b/, "danés"],
    [/\b(czech|checo)\b/, "checo"],
    [/\b(hungarian|hungaro)\b/, "húngaro"],
    [/\b(romanian|rumano)\b/, "rumano"],
];
const LANGUAGE_DEMAND =
    /\b(fluent|fluency|native|proficien(t|cy)|advanced|business|professional|required|mandatory|must|speaker|speaking|c1|c2|b2|fluido|avanzado|excluyente|indispensable|nativo|requerido|obligatorio)\b/;
const LANGUAGE_OPTIONAL = /\b(plus|nice to have|bonus|preferred|valorad[oa]|deseable|advantage|would be|opcional|optional)\b/;
/** Caracteres alrededor del idioma donde tiene que estar la exigencia. */
const LANGUAGE_WINDOW = 40;
/** Idiomas que en inglés son también una palabra común: "polish" es pulir, y el pulido de un producto. */
const AMBIGUOUS_LANGUAGE_WORDS = new Set(["polish"]);
/** Dónde termina la oración anterior: después de esto, la mayúscula no distingue al idioma del verbo. */
const SENTENCE_BREAK = /[.!?:;•·*–—-]$/;
/** Lo que sigue al idioma cuando de verdad se habla de un idioma: "Polish speaker", "Polish (C1)", "Polish and English". */
const LANGUAGE_CONSTRUCTION =
    /^[\s-]*(?:speak(?:er|ers|ing)\b|language\b|(?:and|or|&|\/|,)\s*english\b|[(:,–-]?\s*(?:[abc][12]|native|fluent|advanced)\b|(?:is\s+)?(?:required|mandatory|essential)\b|is\s+a\s+must\b)/;
/** El inglés (o castellano) nombrado cerca: una exigencia del otro lado de esa palabra se refiere a él. */
const ENGLISH_WORD = /\b(english|ingles)\b/g;
/** "German and English are required": el idioma va junto al inglés y la exigencia es de los dos. */
const JOINED_WITH_ENGLISH = /^\s*(?:and|or|&|\/|,|y|o)\s*(?:english|ingles)\b/;

/** Viajes obligatorios o periódicos: no bloquean, pero el usuario tiene que saberlo. */
const TRAVEL =
    /\b(travel|viajar|viajes?)\b[^.\n]{0,30}\b(required|mandatory|monthly|quarterly|weekly|mensual(es)?|trimestral(es)?|semanal(es)?|\d{1,2}\s?%)|\b(required|mandatory|monthly|quarterly|weekly|mensual|trimestral|\d{1,2}\s?%)\b[^.\n]{0,30}\b(travel|viajar|viajes?)\b/;

// Los espacios van de a uno (`\s?`) y no con `\s*`: dos `\s*` seguidos frente a miles de espacios
// hacen backtracking cuadrático, y una oferta armada así trababa el cron varios segundos.
// extractYearsRequired junta antes cada tira de espacios en uno solo.
const YEARS_PATTERNS = [
    // "3+ years of experience", "3-5 years experience", "4 years professional experience"
    /(?<![\d.])(\d{1,2})\s?\+?\s?(?:(?:-|–|to)\s?\d{1,2}\s?\+?\s?)?(?:years?|yrs?)'?(?=[^.\n]{0,40}?\b(?:experience|exp)\b)/gi,
    // "experience of 5+ years", "experience: 3 years"
    /\bexperience\b[^.\n]{0,25}?(?<![\d.])(\d{1,2})\s?\+?\s?(?:years?|yrs?)\b/gi,
    // "al menos 2 años de experiencia", "3 a 5 años de experiencia"
    /(?<![\d.])(\d{1,2})\s?\+?\s?(?:(?:-|–|a)\s?\d{1,2}\s?)?años?(?=[^.\n]{0,40}?\bexperiencia\b)/gi,
    // "experiencia mínima de 5 años"
    /\bexperiencia\b[^.\n]{0,30}?(?<![\d.])(\d{1,2})\s?\+?\s?años?/gi,
];

/** Una frase nueva más corta que esto ("go", "a") no se deja guardar: descartaría demasiadas ofertas. */
export const MIN_AVOID_PHRASE_LENGTH = 3;

/**
 * La frase lista para comparar; null si no tiene letras ni números. El largo no se mira acá: como se compara por
 * palabra entera, una corta que ya estaba guardada ("QA", "C#") sigue filtrando. Las nuevas se frenan al guardar.
 */
function phraseKey(phrase: string): string | null {
    const key = normalize(phrase).trim().replace(/\s+/g, " ");
    return /[\p{L}\p{N}]/u.test(key) ? key : null;
}

/** Si una frase nueva se puede guardar para descartar ofertas: al menos tres caracteres y alguna letra o número. */
export const isValidAvoidPhrase = (phrase: string) => (phraseKey(phrase)?.length ?? 0) >= MIN_AVOID_PHRASE_LENGTH;

/** Expresión que encuentra la frase como palabras enteras: "sap" no está en "asap" ni en "WhatsApp". */
function phrasePattern(phrase: string): RegExp | null {
    const key = phraseKey(phrase);
    if (!key) return null;
    const words = key.split(" ").map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`(?<![\\p{L}\\p{N}])${words.join("\\s+")}(?![\\p{L}\\p{N}])`, "u");
}

/** Si el texto menciona la frase como palabras enteras, sin importar mayúsculas, acentos ni espacios de más. */
export function mentionsPhrase(text: string, phrase: string): boolean {
    return phrasePattern(phrase)?.test(normalize(text)) ?? false;
}

/** Años de experiencia que pide la oferta (el mayor de los requisitos); null si no los dice. */
export function extractYearsRequired(text: string): number | null {
    // Cada tira de espacios (también los Unicode) queda en uno solo, o en un salto de línea si
    // tenía alguno, para que los patrones no crucen más líneas que antes
    const compact = text.replace(/\s+/g, (run) => (run.includes("\n") ? "\n" : " "));
    let max: number | null = null;
    for (const pattern of YEARS_PATTERNS) {
        for (const match of compact.matchAll(pattern)) {
            const years = Number(match[1]);
            if (years > 0 && years <= MAX_PLAUSIBLE_YEARS && (max === null || years > max)) max = years;
        }
    }
    return max;
}

/**
 * Nivel del puesto cuando el título no lo nombra: un número o letra de nivel en el título
 * ("Engineer 4", "L5") o cómo presenta el puesto el comienzo de la descripción.
 */
export function inferSeniority(title: string, description: string): Seniority | null {
    const head = normalize(title);
    if (TITLE_LEVEL_SENIOR.test(head)) return "SENIOR";
    if (TITLE_LEVEL_SEMI.test(head)) return "SEMI_SENIOR";
    const intro = normalize(description.slice(0, DESCRIPTION_HEAD));
    if (JUNIOR_WORDS.test(intro)) return "JUNIOR";
    if (MID_WORDS.test(intro)) return "SEMI_SENIOR";
    if (SENIOR_ROLE.test(intro)) return "SENIOR";
    return null;
}

/**
 * Si una palabra ambigua ("Polish") nombra al idioma. El idioma va siempre con mayúscula y el verbo no; al
 * comienzo de una oración o de una viñeta los dos la llevan, y ahí tiene que seguir una construcción de idioma.
 */
function namesLanguage(cased: string, index: number, word: string): boolean {
    // Todo en mayúsculas es el idioma resaltado ("Must speak POLISH"); en minúsculas es el verbo
    if (/^[A-Z]+$/.test(word) && word.length > 2) return true;
    if (!/^[A-Z][a-z]+$/.test(word)) return false;
    const lead = cased.slice(Math.max(0, index - LANGUAGE_WINDOW), index);
    const previous = lead.trimEnd();
    const gap = lead.slice(previous.length);
    const opensSentence = previous === "" || gap.includes("\n") || (gap !== "" && SENTENCE_BREAK.test(previous));
    if (!opensSentence) return true;
    const after = cased.slice(index + word.length, index + word.length + LANGUAGE_WINDOW).toLowerCase();
    return LANGUAGE_CONSTRUCTION.test(after);
}

/** Idioma que la oferta exige hablar (además de inglés o castellano); null si no pide ninguno. */
export function requiredLanguage(text: string): string | null {
    // Sin acentos pero con las mayúsculas del aviso: hacen falta para distinguir "Polish" de "polish"
    const cased = stripAccents(text);
    for (const [pattern, label] of REQUIRED_LANGUAGES) {
        for (const match of cased.matchAll(new RegExp(pattern.source, "gi"))) {
            if (AMBIGUOUS_LANGUAGE_WORDS.has(match[0].toLowerCase()) && !namesLanguage(cased, match.index, match[0])) continue;
            const end = match.index + match[0].length;
            let before = cased.slice(Math.max(0, match.index - LANGUAGE_WINDOW), match.index).toLowerCase();
            let after = cased.slice(end, end + LANGUAGE_WINDOW).toLowerCase();
            // Lo que está del otro lado de "English" se refiere al inglés: "German client; English level required"
            const lastEnglish = Array.from(before.matchAll(ENGLISH_WORD)).at(-1);
            if (lastEnglish) before = before.slice(lastEnglish.index + lastEnglish[0].length);
            const nextEnglish = JOINED_WITH_ENGLISH.test(after) ? null : after.search(ENGLISH_WORD);
            if (nextEnglish !== null && nextEnglish >= 0) after = after.slice(0, nextEnglish);
            const window = `${before}${match[0].toLowerCase()}${after}`;
            if (LANGUAGE_DEMAND.test(window) && !LANGUAGE_OPTIONAL.test(window)) return label;
        }
    }
    return null;
}

/** Cómo se trabaja según el título, la ubicación y la descripción; null si no lo dicen. */
function statedWorkMode(offer: OfferForEligibility): WorkMode | null {
    // El título y la ubicación mandan: la descripción a veces menciona "remote" como beneficio
    // Con una pista del portal se mira el texto entero antes de creerle, sin lo que parece remoto y no lo es
    const read = (text: string) =>
        offer.workModeHint ? normalize(text).replace(NEGATED_REMOTE, " ").replace(REMOTE_STUDIES, " ") : normalize(text);
    const head = read(`${offer.title} ${offer.location ?? ""}`);
    const body = read(offer.workModeHint ? offer.description : offer.description.slice(0, 4_000));

    const isHybrid = (text: string) => HYBRID.test(text) || (!!offer.workModeHint && HINTED_HYBRID.test(text));
    const isRemote = (text: string) => REMOTE.test(text) || (!!offer.workModeHint && HINTED_REMOTE.test(text));

    let mode: WorkMode | null = null;
    if (isHybrid(head)) mode = "HYBRID";
    else if (ONSITE.test(head)) mode = "ONSITE";
    else if (isRemote(head) || REMOTE_ONLY_SOURCES.has(offer.source)) mode = "REMOTE";
    else if (isHybrid(body)) mode = "HYBRID";
    else if (isRemote(body)) mode = "REMOTE";
    else if (ONSITE.test(body)) mode = "ONSITE";

    if (mode === "REMOTE" && US_HOURS.test(`${head} ${body}`)) return "REMOTE_US_HOURS";
    return mode;
}

/** Cómo se trabaja: lo que dice el aviso y, si no lo dice, la pista del portal; null si no hay ninguna de las dos. */
export function detectWorkMode(offer: OfferForEligibility): WorkMode | null {
    return statedWorkMode(offer) ?? offer.workModeHint ?? null;
}

/** "Solo para USA, Canada" si la ubicación nombra lugares y ninguno es de la región. */
function locationBlocker(location: string | null): string | null {
    if (!location?.trim()) return null;
    const text = normalize(location);
    if (ALLOWED_PLACES.test(text)) return null;
    const places = text.replace(MODE_WORDS, " ").replace(/[^a-z]+/g, " ").trim();
    // La modalidad que antepone Get on Board ("Híbrido · Santiago, Chile") no aporta al motivo
    const shown = location.trim().replace(/^(remoto desde|h[ií]brido\s*·|presencial\s*·)\s*/i, "");
    return places ? `Solo para ${shown}` : null;
}

/** "Solo para Europe" si el título dice para qué región es y no es la nuestra. */
function titleRegionBlocker(title: string): string | null {
    if (ALLOWED_PLACES.test(normalize(title))) return null;
    const region = title.match(TITLE_REGION)?.[0];
    return region ? `Solo para ${region}` : null;
}

/** Corta el lugar donde empieza el resto de la frase: "United States without current..." → "United States". */
const trimPlace = (place: string) => place.split(/\s+(?:without|and|or|with|for|who|that|on|to|at|y|o|sin|con|para)\s+/i)[0].trim();

/** Lugar que la oferta exige (vivir o tener permiso de trabajo), si no es de la región. */
function requiredPlaceOutsideRegion(patterns: RegExp[], text: string): string | null {
    for (const pattern of patterns) {
        const place = text.match(pattern)?.[1]?.trim();
        if (place && !ALLOWED_PLACES.test(normalize(place))) return trimPlace(place);
    }
    return null;
}

const MODE_BLOCKERS: Record<WorkMode, string> = {
    REMOTE: "Remoto",
    REMOTE_US_HOURS: "Horario de EE.UU.",
    HYBRID: "Híbrido",
    ONSITE: "Presencial",
};

const MODE_SUMMARY: Record<WorkMode, string> = {
    REMOTE: "Remoto",
    REMOTE_US_HOURS: "Remoto, horario de EE.UU.",
    HYBRID: "Híbrido",
    ONSITE: "Presencial",
};

const formatUsd = (amount: number) => `${amount.toLocaleString("es-AR")} USD/mes`;

/** Decide si vale la pena postular a la oferta y con qué match mínimo. */
export function checkEligibility(offer: OfferForEligibility, rules: EligibilityRules): Eligibility {
    const blockers: string[] = [];
    const warnings: string[] = [];
    const title = normalize(offer.title);
    const body = normalize(offer.description);
    const stated = statedWorkMode(offer);
    const workMode = stated ?? offer.workModeHint ?? null;
    // Lo que sale solo de la pista del portal se dice así: el aviso no lo afirma
    const origin = stated === null && workMode !== null ? " según la publicación" : "";
    const salary = offer.salaryUsdMonthly ?? null;
    const salaryMax = offer.salaryMaxUsdMonthly ?? salary;
    const seniority = offer.seniority ?? offer.seniorityHint ?? inferSeniority(offer.title, offer.description);
    const language = detectAdLanguage(offer.description);

    if (language === "other") blockers.push("Aviso en otro idioma");

    // Mudarse vale solo si el sueldo publicado supera el mínimo que eligió el usuario. Cuando la oferta
    // pide mudanza, dónde queda y cómo se trabaja son consecuencia de eso: el motivo es uno solo.
    const relocationRequired = RELOCATION.test(body);
    const relocationAccepted =
        relocationRequired && rules.minRelocationSalaryUsd !== null && salary !== null && salary > rules.minRelocationSalaryUsd;

    if (relocationRequired && !relocationAccepted) {
        blockers.push(
            rules.minRelocationSalaryUsd === null
                ? "Pide mudanza"
                : salary === null
                  ? "Pide mudanza sin sueldo publicado"
                  : `Pide mudanza (sueldo ${formatUsd(salary)})`
        );
    }

    const outsideLocation = relocationRequired ? null : locationBlocker(offer.location) ?? titleRegionBlocker(offer.title);
    if (outsideLocation) blockers.push(outsideLocation);

    if (CITIZENSHIP.test(body)) blockers.push("Pide ciudadanía o clearance");

    const residency = relocationRequired ? null : requiredPlaceOutsideRegion(RESIDENCY, offer.description);
    if (residency) blockers.push(`Exige vivir en ${residency}`);

    // Mudarse no da permiso de trabajo: esto se controla siempre
    const authorization = requiredPlaceOutsideRegion([WORK_AUTHORIZATION], offer.description);
    if (authorization) blockers.push(`Pide permiso de trabajo en ${authorization}`);

    // Si la ubicación ya es de afuera, la modalidad no agrega nada al motivo
    const checkMode = !relocationRequired && !outsideLocation;
    if (checkMode && workMode && !rules.workModes.includes(workMode)) {
        blockers.push(`${MODE_BLOCKERS[workMode]}${origin}`);
    } else if (checkMode && (workMode === "HYBRID" || workMode === "ONSITE")) {
        const where = normalize(`${offer.location ?? ""} ${offer.title} ${offer.description.slice(0, 4_000)}`);
        if (!BUENOS_AIRES.test(where)) blockers.push(`${MODE_SUMMARY[workMode]}${origin}${origin && ","} fuera de Buenos Aires`);
    }

    const otherLanguage = requiredLanguage(offer.description);
    if (otherLanguage) blockers.push(`Pide ${otherLanguage}`);

    // Muchos avisos cierran con "Join our Talent Community": una convocatoria lo dice en el título o al presentar
    // el puesto. En un aviso corto el comienzo es la primera mitad, para no leer el pie.
    const intro = normalize(offer.description.slice(0, Math.min(DESCRIPTION_HEAD, Math.ceil(offer.description.length / 2))));
    if (NOT_A_JOB.test(title) || NOT_A_JOB.test(intro)) blockers.push("No es una vacante concreta");
    if (UNPAID_TITLE.test(title) || UNPAID_BODY.test(body)) blockers.push("Sin sueldo");
    const aiRole = AI_ML_TITLE.test(title) || AI_ML_ROLE.test(normalize(offer.roleName ?? ""));
    if (AI_TASKS.test(title) || AI_TASKS_BODY.test(body) || (!aiRole && AI_TRAINING_BODY.test(body))) blockers.push("Tareas para entrenar IA");

    if (rules.minSalaryUsdMonthly != null && salaryMax !== null && salaryMax < rules.minSalaryUsdMonthly) {
        blockers.push(`Sueldo publicado por debajo de tu mínimo (${formatUsd(salaryMax)})`);
    }

    // Como palabras enteras: buscando el pedazo, "sap" descartaba todo aviso que dijera "asap" o "WhatsApp"
    const avoided = (rules.avoidPhrases ?? []).find((phrase) => {
        const pattern = phrasePattern(phrase);
        return pattern !== null && (pattern.test(title) || pattern.test(body));
    });
    if (avoided) blockers.push(`Evitás: ${avoided}`);

    const yearsRequired = extractYearsRequired(offer.description);
    let minScore = rules.minScore;
    if (seniority === "LEAD" || LEADERSHIP.test(title)) {
        blockers.push("Puesto de liderazgo");
    } else if (seniority === "SENIOR" && rules.seniorityPolicy === "JUNIOR_ONLY") {
        blockers.push("Senior");
    } else if (yearsRequired !== null && yearsRequired > MAX_YEARS[rules.seniorityPolicy]) {
        blockers.push(seniority === "SENIOR" ? `Senior: pide ${yearsRequired} años` : `Pide ${yearsRequired} años de experiencia`);
    } else if (seniority === "SENIOR" && rules.seniorityPolicy === "FLEXIBLE") {
        minScore = Math.max(minScore, SENIOR_MIN_SCORE);
        warnings.push("Senior");
    }

    if (relocationAccepted) warnings.push("pide mudanza");
    if (workMode === "REMOTE_US_HOURS") warnings.push("horario de EE.UU.");
    if (workMode === null) warnings.push("modalidad sin indicar");
    if (TRAVEL.test(body)) warnings.push("menciona viajes");

    const summary = [
        workMode && `${MODE_SUMMARY[workMode]}${origin}`,
        seniority && SENIORITY_LABELS[seniority],
        yearsRequired !== null && `pide ${yearsRequired} ${yearsRequired === 1 ? "año" : "años"}`,
        relocationAccepted && "pide mudanza",
        salary !== null && formatUsd(salary),
        // Con solo el tope publicado se muestra como tope, no como lo que se cobra
        salary === null && salaryMax !== null && `hasta ${formatUsd(salaryMax)}`,
    ]
        .filter(Boolean)
        .join(" · ");

    return { blockers, minScore, workMode, yearsRequired, seniority, language, warnings, summary };
}
