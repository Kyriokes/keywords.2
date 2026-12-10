import "server-only";

import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { withProfileLock } from "@/lib/profileLock";
import { aliasKey, matchText, plainTerm, type AliasIndex } from "./core";
import { toKeywordCategory, type KeywordCategory } from "./categories";

export interface DictionaryKeyword {
    id: string;
    name: string;
    category: KeywordCategory;
}

interface Dictionary {
    index: AliasIndex;
    keywords: Map<string, DictionaryKeyword>;
}

// El diccionario verificado es chico (miles de alias): se guarda en memoria por instancia.
// Los cambios hechos desde /admin se ven en esta instancia al momento y en las demás al vencer.
const CACHE_TTL_MS = 60_000;
let cached: { dictionary: Dictionary; loadedAt: number } | null = null;
// La lectura en curso: los pedidos que llegan mientras tanto la esperan en vez de leer todo otra vez
let loading: Promise<Dictionary> | null = null;
// Cambia con cada invalidación: una lectura que empezó antes no pisa lo que se invalidó en el medio
let generation = 0;

export function invalidateDictionary() {
    cached = null;
    loading = null;
    generation++;
}

/**
 * Nombre visible de una keyword. El de una sin verificar lo escribió el primer usuario que mandó el
 * término y lo ven todos los que la usan: si se sabe que no está aprobada (`isApproved: false`) se
 * devuelve sin emoji ni símbolos. El de una aprobada lo eligió un admin y se respeta tal cual.
 */
export function keywordName(keyword: { displayName: string | null; canonicalText: string; isApproved?: boolean }): string {
    const name = keyword.displayName || keyword.canonicalText;
    if (keyword.isApproved !== false) return name;
    return plainTerm(name) || plainTerm(keyword.canonicalText) || name;
}

/** Diccionario verificado: solo keywords aprobadas y no bloqueadas. */
export async function getDictionary(): Promise<Dictionary> {
    if (cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
        return cached.dictionary;
    }
    if (!loading) {
        const started = generation;
        loading = loadDictionary()
            .then((dictionary) => {
                if (started === generation) cached = { dictionary, loadedAt: Date.now() };
                return dictionary;
            })
            .finally(() => {
                if (started === generation) loading = null;
            });
    }
    return loading;
}

async function loadDictionary(): Promise<Dictionary> {
    const aliases = await prisma.keywordAlias.findMany({
        where: { keyword: { isApproved: true, isBlocked: false } },
        select: {
            aliasText: true,
            exactText: true,
            keyword: { select: { id: true, displayName: true, canonicalText: true, category: true } },
        },
    });

    const dictionary: Dictionary = { index: new Map(), keywords: new Map() };
    for (const alias of aliases) {
        dictionary.index.set(alias.aliasText, { keywordId: alias.keyword.id, exactText: alias.exactText });
        dictionary.keywords.set(alias.keyword.id, {
            id: alias.keyword.id,
            name: keywordName(alias.keyword),
            category: toKeywordCategory(alias.keyword.category),
        });
    }
    return dictionary;
}

/** Keywords del diccionario mencionadas en un texto libre (CV u oferta), con cantidad de menciones. */
export async function detectKeywords(text: string): Promise<Array<DictionaryKeyword & { count: number }>> {
    const { index, keywords } = await getDictionary();

    const detected: Array<DictionaryKeyword & { count: number }> = [];
    for (const [keywordId, count] of matchText(text, index)) {
        const keyword = keywords.get(keywordId);
        if (keyword) {
            detected.push({ ...keyword, count });
        }
    }
    return detected;
}

export interface ResolvedTerm {
    id: string;
    name: string;
    verified: boolean;
    blocked: boolean;
}

/**
 * Busca términos sueltos (por ejemplo, los que devuelve el LLM) entre las keywords existentes,
 * verificadas o no. Devuelve un mapa por clave de alias; los que no existen no aparecen.
 */
export async function lookupTerms(terms: string[]): Promise<Map<string, ResolvedTerm>> {
    const keys = Array.from(new Set(terms.map(aliasKey).filter(Boolean)));
    if (keys.length === 0) {
        return new Map();
    }

    const aliases = await prisma.keywordAlias.findMany({
        where: { aliasText: { in: keys } },
        select: {
            aliasText: true,
            keyword: {
                select: { id: true, displayName: true, canonicalText: true, isApproved: true, isBlocked: true },
            },
        },
    });

    return new Map(
        aliases.map((alias) => [
            alias.aliasText,
            {
                id: alias.keyword.id,
                name: keywordName(alias.keyword),
                verified: alias.keyword.isApproved,
                blocked: alias.keyword.isBlocked,
            },
        ])
    );
}

/** Keywords nuevas que un mismo perfil puede sumar al diccionario global en 24 horas. */
export const USER_KEYWORDS_PER_DAY = 200;
const USER_KEYWORDS_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface ResolveTermsOptions {
    /**
     * Perfil a nombre del cual se crean las keywords nuevas. Con él, cada keyword nueva queda anotada
     * a ese perfil y vale el tope diario (USER_KEYWORDS_PER_DAY): los desconocidos que sobran se descartan.
     * Sin él (procesos del sistema) se crean sin dueño y sin tope, como siempre.
     */
    createdByProfileId?: string;
}

/**
 * Guarda como keywords sin verificar los términos que el diccionario no conoce, cada uno con su alias.
 * Con `creator` corre dentro del candado del perfil: contar las de hoy y crear las nuevas es atómico.
 */
async function createUnknownTerms(
    client: Prisma.TransactionClient,
    unknown: Array<[key: string, term: string]>,
    creator?: string
) {
    // canonicalText conserva el formato histórico (minúsculas): así una keyword vieja con el
    // mismo texto se reutiliza en lugar de chocar contra su restricción de unicidad.
    const canonicalByKey = new Map(unknown.map(([key, term]) => [key, term.toLowerCase()]));
    const termByCanonical = new Map<string, string>();
    for (const [key, term] of unknown) {
        const canonical = canonicalByKey.get(key)!;
        if (!termByCanonical.has(canonical)) termByCanonical.set(canonical, term);
    }
    const canonicals = Array.from(termByCanonical.keys());

    let toCreate = canonicals;
    if (creator) {
        // Las que ya existen no gastan cupo: solo se les suma el alias
        const existing = await client.keyword.findMany({
            where: { canonicalText: { in: canonicals } },
            select: { id: true, canonicalText: true },
        });
        const existingTexts = new Set(existing.map((keyword) => keyword.canonicalText));
        const createdToday = await client.keyword.count({
            where: { createdByProfileId: creator, createdAt: { gte: new Date(Date.now() - USER_KEYWORDS_WINDOW_MS) } },
        });
        const remaining = Math.max(0, USER_KEYWORDS_PER_DAY - createdToday);
        toCreate = canonicals.filter((canonical) => !existingTexts.has(canonical)).slice(0, remaining);
    }

    if (toCreate.length > 0) {
        await client.keyword.createMany({
            data: toCreate.map((canonical) => ({
                canonicalText: canonical,
                displayName: termByCanonical.get(canonical)!,
                source: "user",
                ...(creator ? { createdByProfileId: creator } : {}),
            })),
            skipDuplicates: true,
        });
    }

    const keywords = await client.keyword.findMany({
        where: { canonicalText: { in: canonicals } },
        select: { id: true, canonicalText: true },
    });
    const idByCanonical = new Map(keywords.map((keyword) => [keyword.canonicalText, keyword.id]));

    // Los que quedaron fuera del cupo no tienen keyword: tampoco se les crea alias
    const aliases = unknown.flatMap(([key]) => {
        const keywordId = idByCanonical.get(canonicalByKey.get(key)!);
        return keywordId ? [{ aliasText: key, keywordId }] : [];
    });
    if (aliases.length > 0) {
        await client.keywordAlias.createMany({ data: aliases, skipDuplicates: true });
    }
}

/**
 * Convierte términos sueltos en ids de keyword. Los que el diccionario no conoce se guardan
 * como keywords sin verificar (con su alias, para que la próxima variante caiga en la misma).
 * Las bloqueadas se descartan. Con `createdByProfileId` las nuevas quedan a nombre de ese perfil
 * y sujetas a su tope diario; los términos que no entran se descartan en silencio.
 */
export async function resolveTerms(terms: string[], options: ResolveTermsOptions = {}): Promise<string[]> {
    const termByKey = new Map<string, string>();
    for (const term of terms) {
        const key = aliasKey(term);
        if (key && !termByKey.has(key)) {
            // Sin emoji ni símbolos: si el término es nuevo, este texto queda como su nombre para todos
            termByKey.set(key, plainTerm(term));
        }
    }
    if (termByKey.size === 0) {
        return [];
    }

    let known = await lookupTerms(Array.from(termByKey.values()));
    const unknown = Array.from(termByKey).filter(([key]) => !known.has(key));

    if (unknown.length > 0) {
        const creator = options.createdByProfileId;
        if (creator) {
            await withProfileLock(creator, (tx) => createUnknownTerms(tx, unknown, creator));
        } else {
            await createUnknownTerms(prisma, unknown);
        }

        // Se vuelve a leer: si otro request creó el mismo alias en el medio, gana el que quedó guardado
        known = await lookupTerms(Array.from(termByKey.values()));
    }

    const ids = new Set<string>();
    for (const key of termByKey.keys()) {
        const keyword = known.get(key);
        if (keyword && !keyword.blocked) {
            ids.add(keyword.id);
        }
    }
    return Array.from(ids);
}

/** Margen para no borrar una keyword recién creada cuya postulación todavía se está guardando. */
export const ORPHAN_KEYWORD_GRACE_MS = 10 * 60 * 1000;

/**
 * Borra las keywords sin verificar que el perfil sumó al diccionario y que ya no usa ninguna postulación
 * ni CV (de nadie). Se llama después de borrar postulaciones: sin esto cada término inventado quedaba
 * para siempre en el diccionario global. Las aprobadas y las bloqueadas son decisiones del admin: no se tocan.
 * Los alias se van en cascada. Devuelve cuántas borró; si falla no tira, porque es mantenimiento.
 */
export async function deleteOrphanKeywords(profileId: string): Promise<number> {
    try {
        const { count } = await prisma.keyword.deleteMany({
            where: {
                createdByProfileId: profileId,
                source: "user",
                isApproved: false,
                isBlocked: false,
                createdAt: { lt: new Date(Date.now() - ORPHAN_KEYWORD_GRACE_MS) },
                jobApplications: { none: {} },
                cvs: { none: {} },
            },
        });
        return count;
    } catch (error) {
        console.error("No se pudieron borrar las keywords sin uso", error);
        return 0;
    }
}

export interface OfferKeyword {
    nombre: string;
    cantidad: number;
    /** false si el término todavía no está en el diccionario. */
    verificada: boolean;
}

/**
 * Estandariza las keywords de una oferta: pasa las del LLM por el diccionario (uniendo variantes
 * del mismo término) y suma las que el diccionario encuentra en el texto y el LLM omitió.
 * No guarda nada: solo arma lo que el usuario va a revisar.
 */
export async function standardizeOfferKeywords(
    aiKeywords: Array<{ nombre: string; cantidad: number }>,
    offerText: string,
    max: number
): Promise<OfferKeyword[]> {
    const known = await lookupTerms(aiKeywords.map((keyword) => keyword.nombre));
    const byIdentity = new Map<string, OfferKeyword>();

    for (const keyword of aiKeywords) {
        const key = aliasKey(keyword.nombre);
        if (!key) continue;

        const match = known.get(key);
        if (match?.blocked) continue;

        const identity = match ? `id:${match.id}` : `key:${key}`;
        const existing = byIdentity.get(identity);
        if (existing) {
            existing.cantidad += keyword.cantidad;
        } else {
            byIdentity.set(identity, {
                // El nombre de una sin verificar lo puso otro usuario: se muestra el término de este
                nombre: match?.verified ? match.name : keyword.nombre,
                cantidad: keyword.cantidad,
                verificada: match?.verified ?? false,
            });
        }
    }

    const detected = await detectKeywords(offerText);
    for (const keyword of detected.sort((a, b) => b.count - a.count)) {
        const identity = `id:${keyword.id}`;
        if (!byIdentity.has(identity)) {
            byIdentity.set(identity, { nombre: keyword.name, cantidad: keyword.count, verificada: true });
        }
    }

    return Array.from(byIdentity.values()).slice(0, max);
}
