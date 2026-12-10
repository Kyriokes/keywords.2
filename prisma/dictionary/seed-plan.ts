export interface AliasOwner {
    keywordId: string;
    isApproved: boolean;
    isBlocked: boolean;
}

export type SeedAliasStep = "create" | "keep" | "conflict" | "blocked" | "merge";

/** Qué hace la semilla con un alias de una entrada, según qué keyword lo tiene hoy. */
export function planSeedAlias(owner: AliasOwner | undefined, keywordId: string): SeedAliasStep {
    if (!owner) return "create";
    if (owner.keywordId === keywordId) return "keep";
    // Otra entrada verificada ya usa ese alias: no se pisa, se informa
    if (owner.isApproved) return "conflict";
    // Un admin bloqueó ese término: fusionarlo con la entrada lo sacaría del bloqueo
    if (owner.isBlocked) return "blocked";
    // El alias era de un término sin verificar: es una variante de esta entrada
    return "merge";
}
