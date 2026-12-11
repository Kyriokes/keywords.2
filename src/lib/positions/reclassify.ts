import type { ReclassifyProgress } from "@/actions/roles-actions";
import type { ActionResult } from "@/lib/validation";

export interface ReclassifyOutcome {
    /** Postulaciones que quedaron con rol, sumando todas las tandas. */
    reclassified: number;
    /** false si alguna tanda falló: quedaron postulaciones sin revisar. */
    complete: boolean;
    /** Por qué no terminó, cuando el servidor lo dijo. */
    message?: string;
}

/**
 * El servidor reclasifica por tandas con un tope por llamada. Esto pide las que faltan, desde el
 * cursor de cada respuesta, hasta que no quede ninguna. Si una tanda falla no tira: devuelve lo que
 * ya quedó clasificado, para que la pantalla no informe de más ni de menos.
 */
export async function finishReclassify(
    first: ReclassifyProgress,
    next: (after: string) => Promise<ActionResult<ReclassifyProgress>>
): Promise<ReclassifyOutcome> {
    let reclassified = first.reclassified;
    let cursor = first.nextCursor;

    while (cursor) {
        let result: ActionResult<ReclassifyProgress>;
        try {
            result = await next(cursor);
        } catch {
            return { reclassified, complete: false };
        }
        if (!result.ok) return { reclassified, complete: false, message: result.message };

        reclassified += result.data.reclassified;
        // Un cursor que no avanza repetiría la misma tanda para siempre
        if (result.data.nextCursor === cursor) return { reclassified, complete: false };
        cursor = result.data.nextCursor;
    }
    return { reclassified, complete: true };
}
