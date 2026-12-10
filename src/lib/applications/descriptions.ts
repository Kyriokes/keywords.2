import { isRecordId } from "@/lib/validation";

// Las descripciones de las postulaciones se piden aparte de la lista del panel y de a lotes: todas juntas, con
// cientos de ofertas, son varios MB en una sola respuesta y la exportación fallaba justo cuando más hacía falta.

/** Descripciones por pedido. Cada una puede tener hasta 40.000 caracteres: 50 entran holgadas en una respuesta. */
export const DESCRIPTIONS_BATCH_SIZE = 50;

/** Los ids de un lote que pide el navegador, sin repetidos; null si no es una lista de ids de ese tamaño. */
export function parseDescriptionIds(ids: unknown): string[] | null {
    if (!Array.isArray(ids) || ids.length > DESCRIPTIONS_BATCH_SIZE || !ids.every(isRecordId)) return null;
    return Array.from(new Set(ids));
}

/** Junta las descripciones de `ids` pidiéndolas de a un lote por vez, uno detrás de otro. */
export async function fetchDescriptionsInBatches(
    ids: string[],
    fetchBatch: (ids: string[]) => Promise<Record<string, string>>
): Promise<Record<string, string>> {
    const descriptions: Record<string, string> = {};
    for (let start = 0; start < ids.length; start += DESCRIPTIONS_BATCH_SIZE) {
        Object.assign(descriptions, await fetchBatch(ids.slice(start, start + DESCRIPTIONS_BATCH_SIZE)));
    }
    return descriptions;
}
