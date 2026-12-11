// Orígenes que indican que la entrada ya estuvo en el diccionario: si hoy no está aprobada, fue un admin
const DECIDED_SOURCES = new Set(["admin", "seed", "onet"]);

export interface AliasOwner {
    keywordId: string;
    isApproved: boolean;
    isBlocked: boolean;
    source?: string | null;
}

export type SeedAliasStep = "create" | "keep" | "conflict" | "blocked" | "unapproved" | "merge";

/** Qué hace la semilla con un alias de una entrada, según qué keyword lo tiene hoy. */
export function planSeedAlias(owner: AliasOwner | undefined, keywordId: string): SeedAliasStep {
    if (!owner) return "create";
    if (owner.keywordId === keywordId) return "keep";
    // Otra entrada verificada ya usa ese alias: no se pisa, se informa
    if (owner.isApproved) return "conflict";
    // Un admin bloqueó ese término: fusionarlo con la entrada lo sacaría del bloqueo
    if (owner.isBlocked) return "blocked";
    // Un admin desaprobó esa entrada: fusionarla la borraría
    if (owner.source && DECIDED_SOURCES.has(owner.source)) return "unapproved";
    // El alias era de un término sin verificar: es una variante de esta entrada
    return "merge";
}

export interface SeededKeyword {
    isApproved: boolean;
    isBlocked: boolean;
    source: string | null;
}

export type SeedKeywordStep = "create" | "promote" | "keep" | "blocked" | "unapproved";


/** Qué hace la semilla con una entrada de tech.json, según cómo está hoy en la base. */
export function planSeedKeyword(existing: SeededKeyword | undefined): SeedKeywordStep {
    if (!existing) return "create";
    // Un admin bloqueó ese término: se deja así
    if (existing.isBlocked) return "blocked";
    if (existing.isApproved) return "keep";
    // Un admin la desaprobó (o la sembrada quedó sin aprobar por su decisión): no se vuelve a aprobar
    if (existing.source && DECIDED_SOURCES.has(existing.source)) return "unapproved";
    // Ya existía como término sin verificar que cargó un usuario: pasa a ser la entrada del diccionario
    return "promote";
}
