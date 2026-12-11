// Clasificador de títulos de oferta: función pura, sin imports de servidor, para usarla
// igual desde la app, los tests y los scripts de `prisma/dictionary`.
import {
    MAX_ALIAS_WORDS,
    aliasKey,
    matchesExactAlias,
    tokenizeText,
    type AliasIndex,
    type Mention,
    type TextToken,
} from "../keywords/core";
import {
    BACKEND_ROLE,
    DEV_WORDS,
    EXACT_HINTS,
    FRONTEND_ROLE,
    FULL_STACK_ROLE,
    GENERIC_ROLE,
    NEEDS_TECH_SIGNAL,
    NON_TECH_PHRASES,
    SENIORITY_LEVELS,
    SENIORITY_TERMS,
    TECH_HINTS,
    TECH_SIGNALS,
    TITLE_NOISE,
    WEAK_SENIORITY_TERMS,
    WEB_ROLE,
    type Seniority,
} from "./rules";

export interface RoleSource {
    id: string;
    name: string;
    /** Claves de alias (ver aliasKey) con las que el rol aparece dentro de un título. */
    aliasKeys: string[];
}

export interface RoleDictionary {
    /** Alias de rol → id de rol. */
    index: AliasIndex;
    /** Tecnología → id del rol que sugiere. */
    hints: AliasIndex;
    /** Rol genérico: solo aplica cuando no hay nada más específico. */
    genericRoleId: string | null;
    frontendRoleId: string | null;
    backendRoleId: string | null;
    fullStackRoleId: string | null;
    /** Rol amplio de desarrollo web: solo aplica si el título no nombra uno más preciso. */
    webRoleId: string | null;
}

export interface TitleClassification {
    roleId: string | null;
    seniority: Seniority | null;
    /**
     * El nivel más alto que nombra el título. Con un solo nivel es el mismo que `seniority`; con un
     * rango ("Sr/Ssr") `seniority` queda en null y este sirve solo para los filtros de nivel.
     */
    highestSeniority: Seniority | null;
    /** El título sin seniority ni palabras de relleno, en minúsculas: agrupa títulos parecidos. */
    core: string;
}

export function buildRoleDictionary(roles: RoleSource[]): RoleDictionary {
    const idByName = new Map(roles.map((role) => [role.name, role.id]));

    const index: AliasIndex = new Map();
    for (const role of roles) {
        for (const key of role.aliasKeys) {
            if (key) index.set(key, { keywordId: role.id });
        }
    }

    const exactHints = new Map(EXACT_HINTS.map((hint) => [aliasKey(hint), hint]));
    const hints: AliasIndex = new Map();
    for (const [roleName, technologies] of Object.entries(TECH_HINTS)) {
        const roleId = idByName.get(roleName);
        if (!roleId) continue;
        for (const technology of technologies) {
            const key = aliasKey(technology);
            hints.set(key, { keywordId: roleId, exactText: exactHints.get(key) ?? null });
        }
    }

    return {
        index,
        hints,
        genericRoleId: idByName.get(GENERIC_ROLE) ?? null,
        frontendRoleId: idByName.get(FRONTEND_ROLE) ?? null,
        backendRoleId: idByName.get(BACKEND_ROLE) ?? null,
        fullStackRoleId: idByName.get(FULL_STACK_ROLE) ?? null,
        webRoleId: idByName.get(WEB_ROLE) ?? null,
    };
}

const seniorityIndex: AliasIndex = new Map(
    Object.entries(SENIORITY_TERMS).flatMap(([level, terms]) =>
        terms.map((term) => [aliasKey(term), { keywordId: level }] as const)
    )
);

const weakSeniorityKeys = new Set(WEAK_SENIORITY_TERMS.map(aliasKey));
const noiseKeys = new Set(TITLE_NOISE.map(aliasKey));
const needsSignalKeys = new Set(NEEDS_TECH_SIGNAL.map(aliasKey));
const techSignalKeys = new Set(TECH_SIGNALS.map(aliasKey));
const devWordKeys = new Set(DEV_WORDS.map(aliasKey));
const nonTechIndex: AliasIndex = new Map(NON_TECH_PHRASES.map((phrase) => [aliasKey(phrase), { keywordId: phrase }]));
// Conectores que pueden ir entre la palabra de desarrollo y la tecnología ("desarrollador en go")
const connectorKeys = new Set(["de", "en"]);

/**
 * Un alias exacto en un título: la escritura exacta, la misma TODO EN MAYÚSCULAS (habitual en los
 * portales) o, en minúsculas, si va pegada a una palabra de desarrollo ("desarrollador go").
 */
function matchesExactInTitle(tokens: TextToken[], position: number, exactText: string): boolean {
    const token = tokens[position];
    if (matchesExactAlias(token, exactText) || matchesExactAlias(token, exactText.toUpperCase())) return true;
    if (!matchesExactAlias(token, exactText.toLowerCase())) return false;

    const isDevWord = (index: number) => index >= 0 && index < tokens.length && devWordKeys.has(tokens[index].key);
    const isConnector = (index: number) => index >= 0 && index < tokens.length && connectorKeys.has(tokens[index].key);
    return (
        isDevWord(position - 1) ||
        isDevWord(position + 1) ||
        (isConnector(position - 1) && isDevWord(position - 2))
    );
}

/**
 * Todas las coincidencias posibles, también las que se solapan. Un título es corto y lo que
 * importa es la frase más específica, esté donde esté: en "Analista QA Automation" tiene
 * que ganar "QA Automation" aunque "Analista QA" empiece antes.
 */
function allMentions(tokens: TextToken[], index: AliasIndex): Mention[] {
    const mentions: Mention[] = [];
    for (let start = 0; start < tokens.length; start++) {
        let key = "";
        for (let size = 1; size <= MAX_ALIAS_WORDS && start + size <= tokens.length; size++) {
            key += tokens[start + size - 1].key;
            const entry = index.get(key);
            if (!entry) continue;
            // Igual que en texto libre: un alias exacto es una sola palabra escrita tal cual
            if (entry.exactText && (size > 1 || !matchesExactInTitle(tokens, start, entry.exactText))) continue;
            mentions.push({ keywordId: entry.keywordId, start, size });
        }
    }
    return mentions;
}

/** La coincidencia más larga; si empatan, la que aparece primero. */
function mostSpecific(mentions: Mention[]): Mention | null {
    return mentions.reduce<Mention | null>(
        (best, mention) => (!best || mention.size > best.size ? mention : best),
        null
    );
}

/** De las coincidencias que se pisan queda la más larga: "semi senior" le gana a "senior". */
function withoutOverlaps(mentions: Mention[]): Mention[] {
    const kept: Mention[] = [];
    for (const mention of [...mentions].sort((a, b) => b.size - a.size)) {
        const end = mention.start + mention.size;
        if (kept.every((other) => end <= other.start || mention.start >= other.start + other.size)) {
            kept.push(mention);
        }
    }
    return kept;
}

function pickRole(mentions: Mention[], dictionary: RoleDictionary): Mention | null {
    const { frontendRoleId, backendRoleId, fullStackRoleId } = dictionary;
    const ids = new Set(mentions.map((mention) => mention.keywordId));

    // Frontend y backend en el mismo título es un puesto full stack
    if (fullStackRoleId && frontendRoleId && backendRoleId && ids.has(frontendRoleId) && ids.has(backendRoleId)) {
        const first = mentions.find((mention) => mention.keywordId === frontendRoleId || mention.keywordId === backendRoleId)!;
        return { ...first, keywordId: fullStackRoleId };
    }
    return mostSpecific(mentions);
}

/**
 * Deduce el rol y el seniority de un título de oferta.
 *
 * Orden: una frase de rol específica; si no hay, el rol amplio de desarrollo web;
 * si no hay, una tecnología que delate el rol;
 * si no hay, el rol genérico de desarrollo; si tampoco, queda sin clasificar.
 * Las palabras que también se usan fuera de IT necesitan otra señal técnica (ver NEEDS_TECH_SIGNAL).
 */
export function classifyTitle(title: string, dictionary: RoleDictionary): TitleClassification {
    const tokens = tokenizeText(title);

    // Una palabra que fuera de IT significa otra cosa ("Redes Sociales", "Go To Market") no alcanza
    // sola: hace falta una palabra técnica, o un rol o una tecnología que no estén en duda. Sin esa
    // señal todas las coincidencias del título están en duda y no se usa ninguna.
    const inDoubt = (mention: Mention) => mention.size === 1 && needsSignalKeys.has(tokens[mention.start].key);
    // Dentro de una frase que no es IT ("Analista de Redes Sociales") la palabra ambigua no cuenta nunca
    const nonTechTokens = new Set<number>();
    for (const phrase of allMentions(tokens, nonTechIndex)) {
        for (let offset = 0; offset < phrase.size; offset++) nonTechTokens.add(phrase.start + offset);
    }
    const usable = (mention: Mention) => !(inDoubt(mention) && nonTechTokens.has(mention.start));
    const candidateRoles = allMentions(tokens, dictionary.index).filter(usable);
    const candidateHints = allMentions(tokens, dictionary.hints).filter(usable);
    const hasTechSignal =
        tokens.some((token) => techSignalKeys.has(token.key)) ||
        [...candidateRoles, ...candidateHints].some((mention) => !inDoubt(mention));

    const roleMentions = hasTechSignal ? candidateRoles : [];
    const hintMentions = hasTechSignal ? candidateHints : [];
    const generic = roleMentions.filter((mention) => mention.keywordId === dictionary.genericRoleId);
    // "Desarrollador Web Full Stack" es full stack y "Desarrollador Web Backend" es backend:
    // el rol web solo decide cuando el título no nombra ninguno más preciso
    const web = roleMentions.filter((mention) => mention.keywordId === dictionary.webRoleId);
    const specific = roleMentions.filter(
        (mention) => mention.keywordId !== dictionary.genericRoleId && mention.keywordId !== dictionary.webRoleId
    );

    const role =
        pickRole(specific, dictionary) ??
        mostSpecific(web) ??
        pickRole(hintMentions, dictionary) ??
        mostSpecific(generic);

    // El seniority se busca fuera de la frase de rol: en "Tech Lead", "Lead" es parte del puesto
    const inRole = (position: number) => !!role && position >= role.start && position < role.start + role.size;

    // "Lead", "staff" o "middle" también son palabras comunes ("Lead Generation", "Middle Office"):
    // valen como nivel solo si hay un rol y están pegadas a un rol o una tecnología del título
    const roleTokens = new Set<number>();
    for (const mention of [...roleMentions, ...hintMentions]) {
        for (let offset = 0; offset < mention.size; offset++) roleTokens.add(mention.start + offset);
    }
    const nextToRole = (position: number) => roleTokens.has(position - 1) || roleTokens.has(position + 1);
    const isWeak = (mention: Mention) => mention.size === 1 && weakSeniorityKeys.has(tokens[mention.start].key);

    const levelMentions = withoutOverlaps(
        allMentions(tokens, seniorityIndex).filter((mention) => !inRole(mention.start))
    ).filter((mention) => !isWeak(mention) || (!!role && nextToRole(mention.start)));

    // Con dos niveles distintos ("QA Senior/Junior") no se elige uno: queda sin nivel
    const levels = new Set(levelMentions.map((mention) => mention.keywordId));
    const seniority = levels.size === 1 ? (levelMentions[0].keywordId as Seniority) : null;
    const highestSeniority = SENIORITY_LEVELS.filter((level) => levels.has(level)).at(-1) ?? null;

    const inSeniority = (position: number) =>
        levelMentions.some((mention) => position >= mention.start && position < mention.start + mention.size);

    const core = tokens
        .filter((token, position) => !inSeniority(position) && !noiseKeys.has(token.key))
        .map((token) => token.raw.toLowerCase())
        .join(" ");

    return { roleId: role?.keywordId ?? null, seniority, highestSeniority, core };
}
