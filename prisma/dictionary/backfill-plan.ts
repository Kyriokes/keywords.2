import { aliasKey } from "../../src/lib/keywords/core";

export interface PlanKeyword {
    id: string;
    name: string;
    isApproved: boolean;
    /** Bloqueada por un admin: no se fusiona con otra, porque eso la sacaría del bloqueo. */
    isBlocked?: boolean;
    /** Claves de alias que ya tiene guardadas. Las keywords anteriores al diccionario no tienen ninguna. */
    aliasKeys: string[];
}

export type PlanStep =
    | { type: "alias"; keywordId: string; aliasText: string }
    | { type: "merge"; sourceId: string; targetId: string };

/**
 * Decide cómo llevar al diccionario las keywords que todavía no tienen alias:
 * si su clave ya pertenece a otra keyword se fusionan con ella; si no, se les crea el alias.
 * Dos variantes sin verificar del mismo término ("node.js" y "nodejs") terminan en una sola.
 */
export function planKeywordBackfill(keywords: PlanKeyword[]): PlanStep[] {
    const ownerByKey = new Map<string, string>();
    for (const keyword of keywords) {
        for (const key of keyword.aliasKeys) {
            ownerByKey.set(key, keyword.id);
        }
    }

    const steps: PlanStep[] = [];
    const withoutAlias = keywords
        .filter((keyword) => keyword.aliasKeys.length === 0)
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

    for (const keyword of withoutAlias) {
        const key = aliasKey(keyword.name);
        if (!key) continue;

        const ownerId = ownerByKey.get(key);
        if (!ownerId) {
            ownerByKey.set(key, keyword.id);
            steps.push({ type: "alias", keywordId: keyword.id, aliasText: key });
        } else if (!keyword.isApproved && !keyword.isBlocked) {
            // Una entrada ya verificada o bloqueada nunca se borra: en ese caso se deja como está
            steps.push({ type: "merge", sourceId: keyword.id, targetId: ownerId });
        }
    }

    return steps;
}

/** El mismo margen que usa la app (ORPHAN_KEYWORD_GRACE_MS en src/lib/keywords/dictionary.ts). */
export const ORPHAN_GRACE_MS = 10 * 60 * 1000;

/**
 * Keywords sin verificar que ya no usa ninguna postulación ni CV. Las bloqueadas y las desaprobadas
 * son una decisión del admin y no se borran; las recién creadas tampoco, porque su postulación puede estar guardándose.
 */
export function orphanKeywordWhere(now: Date) {
    return {
        isApproved: false,
        isBlocked: false,
        createdAt: { lt: new Date(now.getTime() - ORPHAN_GRACE_MS) },
        jobApplications: { none: {} },
        cvs: { none: {} },
        // Lo que un admin desaprobó es una decisión suya: no se borra. Con source null no alcanza
        // con { not: "admin" }, porque en SQL una comparación con NULL nunca es verdadera
        OR: [{ source: null }, { source: { not: "admin" } }],
    };
}
