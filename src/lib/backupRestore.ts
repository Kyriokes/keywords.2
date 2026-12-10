import { z } from "zod";
import type { ActionResult } from "@/lib/validation";

interface ProviderStats {
    generated: number;
    accepted: number;
    rejected: number;
}

/** Lo que "Restaurar" puede reponer de un archivo de backup, ya validado. */
export interface RestorableBackup {
    /** Puestos deseados a reponer; null si el archivo no los trae. */
    positions: string[] | null;
    /** Estadísticas de proveedores de este navegador; null si el archivo no las trae. */
    stats: Record<string, ProviderStats> | null;
    /** Lo que el archivo trae y esta restauración no vuelve a cargar. */
    notRestored: { applications: number; cvs: number };
}

export type BackupParse = { ok: true; backup: RestorableBackup } | { ok: false; message: string };

const counter = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
// Las estadísticas van directo al almacenamiento del navegador: solo entran con esta forma exacta
const statsSchema = z.record(
    z.string().regex(/^[A-Za-z0-9][\w .:-]{0,63}$/),
    z.object({ generated: counter, accepted: counter, rejected: counter })
);
const positionsSchema = z.array(z.string());

const countOf = (value: unknown) => (Array.isArray(value) ? value.length : 0);

/**
 * Lee un archivo de backup y lo valida entero antes de tocar nada: si los puestos o las estadísticas
 * no tienen la forma esperada se rechaza el archivo completo, no se repone la mitad.
 */
export function parseBackup(text: string): BackupParse {
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        return { ok: false, message: "El archivo no es un JSON válido." };
    }
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
        return { ok: false, message: "El archivo no tiene el formato de un backup." };
    }
    const file = data as Record<string, unknown>;

    let positions: string[] | null = null;
    if (file.positions !== undefined) {
        const parsed = positionsSchema.safeParse(file.positions);
        if (!parsed.success) {
            return { ok: false, message: "Los puestos del archivo no son una lista de textos. No se restauró nada." };
        }
        positions = parsed.data;
    }

    let stats: Record<string, ProviderStats> | null = null;
    if (file.stats !== undefined) {
        // JSON.parse deja "__proto__" como una clave más: no es el nombre de ningún proveedor
        const parsed = Object.hasOwn(file.stats ?? {}, "__proto__") ? null : statsSchema.safeParse(file.stats);
        if (!parsed?.success) {
            return { ok: false, message: "Las estadísticas del archivo no tienen el formato esperado. No se restauró nada." };
        }
        stats = parsed.data;
    }

    if (!positions && !stats) {
        return {
            ok: false,
            message: "El archivo no trae puestos ni estadísticas, que es lo único que se puede restaurar desde acá.",
        };
    }

    return { ok: true, backup: { positions, stats, notRestored: { applications: countOf(file.applications), cvs: countOf(file.cvs) } } };
}

export interface RestoreTarget {
    /** Reemplaza los puestos deseados en el servidor. */
    savePositions: (positions: string[]) => Promise<ActionResult<{ roles: string[]; dropped: string[] }>>;
    /** Reemplaza las estadísticas guardadas en este navegador. */
    importStats: (stats: Record<string, ProviderStats>) => void;
}

export interface RestoreReport {
    /** Puestos que quedaron guardados y los que se descartaron por no ser roles; null si el archivo no traía. */
    positions: { saved: string[]; dropped: string[] } | null;
    /** Proveedores cuyas estadísticas se repusieron; null si el archivo no traía. */
    statsProviders: number | null;
    notRestored: { applications: number; cvs: number };
}

export type RestoreResult = ({ ok: true } & RestoreReport) | { ok: false; message: string };

/**
 * Repone lo que trae el backup. Primero va lo único que puede fallar (guardar los puestos en el
 * servidor) y se espera su respuesta; las estadísticas, que son locales, se reponen solo si eso salió
 * bien. Así el resultado es todo o nada, y lo que se informa es lo que de verdad pasó.
 */
export async function restoreBackup(backup: RestorableBackup, target: RestoreTarget): Promise<RestoreResult> {
    let positions: RestoreReport["positions"] = null;
    if (backup.positions) {
        let result: Awaited<ReturnType<RestoreTarget["savePositions"]>>;
        try {
            result = await target.savePositions(backup.positions);
        } catch {
            return { ok: false, message: "No se restauró nada: no se pudieron guardar los puestos." };
        }
        if (!result.ok) return { ok: false, message: `No se restauró nada: ${result.message}` };
        positions = { saved: result.data.roles, dropped: result.data.dropped };
    }

    if (backup.stats) target.importStats(backup.stats);

    return {
        ok: true,
        positions,
        statsProviders: backup.stats ? Object.keys(backup.stats).length : null,
        notRestored: backup.notRestored,
    };
}

const plural = (count: number, one: string, many: string) => (count === 1 ? `1 ${one}` : `${count} ${many}`);

/** El texto para el usuario: "restaurado" solo si se repuso todo lo que traía el archivo. */
export function describeRestore(report: RestoreReport): { complete: boolean; message: string } {
    const restored: string[] = [];
    const missing: string[] = [];

    if (report.positions) {
        const { saved, dropped } = report.positions;
        restored.push(
            saved.length > 0
                ? plural(saved.length, "puesto deseado", "puestos deseados")
                : "ningún puesto deseado (tu lista quedó vacía)"
        );
        if (dropped.length > 0) {
            missing.push(
                `${plural(dropped.length, "puesto que no es un rol", "puestos que no son roles")} del diccionario (${dropped.join(", ")})`
            );
        }
    }
    if (report.statsProviders !== null) {
        restored.push(`las estadísticas de ${plural(report.statsProviders, "proveedor", "proveedores")}`);
    }

    const { applications, cvs } = report.notRestored;
    const fileOnly = [
        ...(applications > 0 ? [plural(applications, "postulación", "postulaciones")] : []),
        ...(cvs > 0 ? [plural(cvs, "CV", "CVs")] : []),
    ];
    if (fileOnly.length > 0) {
        missing.push(`${fileOnly.join(" y ")} del archivo (desde acá solo se reponen puestos y estadísticas)`);
    }

    if (missing.length === 0) return { complete: true, message: `Backup restaurado: ${restored.join(" y ")}.` };
    return {
        complete: false,
        message: `Restauración parcial. Se repuso: ${restored.join(" y ")}. No se repuso: ${missing.join("; ")}.`,
    };
}
