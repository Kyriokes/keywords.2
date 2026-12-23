/**
 * Empresas seguidas que ya no existen en su ATS, según lo que anotaron las últimas búsquedas (la idea es la de
 * dead-boards.mjs de career-ops). Solo cuenta un 404: un timeout, un bloqueo o un error del portal no dicen nada.
 * Los portales que responden con una lista vacía por una empresa que no existe quedan sin detectar: no se puede saber.
 * Función pura; marcar es todo lo que se hace con esto, nunca se deja de seguir sola.
 */

import { parseAtsBoard } from "./sources";
import type { SourceStats } from "./stats";

/** 404 seguidos para darla por muerta. */
export const DEAD_BOARD_MISSES = 3;

/**
 * `runs` es el `bySource` de cada búsqueda, de la más nueva a la más vieja. Una búsqueda que no consultó la empresa
 * no cuenta ni corta la racha; cualquier otra respuesta que no sea un 404 la corta.
 */
export function deadBoards(runs: Record<string, SourceStats>[], following: string[]): string[] {
    return following.filter((board) => {
        const key = parseAtsBoard(board)?.key;
        if (!key) return false;
        let misses = 0;
        for (const run of runs) {
            const stats = run[key];
            if (!stats) continue;
            if (!stats.notFound) return false;
            if (++misses >= DEAD_BOARD_MISSES) return true;
        }
        return false;
    });
}
