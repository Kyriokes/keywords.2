/**
 * El match de una oferta con el CV, igual para la búsqueda, "Probar filtros", la carga a mano y
 * scripts/compare-match.ts. Sin base: el diccionario lo pasa quien llama.
 */
import { splitRequirements } from "@/lib/ingest/stack";
import { computeMatchScore, computeWeightedScore } from "./prepare";

/**
 * true si el match mira primero lo que el aviso exige. Apagado salvo que MATCH_BY_REQUIREMENTS valga "1": cambia
 * qué ofertas entran a la cola, así que lo enciende el usuario después de ver scripts/compare-match.ts.
 */
export const matchByRequirements = () => process.env.MATCH_BY_REQUIREMENTS === "1";

export interface OfferSections<T> {
    required: T[];
    preferred: T[];
}

/**
 * De las tecnologías de la oferta (`all`), cuáles exige el aviso y cuáles solo le suman. Una que está en las dos
 * secciones es obligatoria. `detect` es el diccionario; se consulta una vez por sección que tenga texto.
 */
export async function offerSections<T extends { id: string }>(
    description: string,
    all: T[],
    detect: (text: string) => Promise<{ id: string }[]>
): Promise<OfferSections<T>> {
    const text = splitRequirements(description);
    const idsIn = async (section: string) => new Set(section ? (await detect(section)).map((keyword) => keyword.id) : []);
    const [requiredIds, preferredIds] = await Promise.all([idsIn(text.required), idsIn(text.preferred)]);
    return {
        required: all.filter((keyword) => requiredIds.has(keyword.id)),
        preferred: all.filter((keyword) => preferredIds.has(keyword.id) && !requiredIds.has(keyword.id)),
    };
}

export interface OfferMatch {
    /** El que se muestra, se guarda y decide si entra a la cola. */
    score: number | null;
    /** El que cuenta todas las tecnologías por igual. Con el interruptor apagado, el mismo número. */
    plain: number | null;
}

export function scoreOffer(input: Parameters<typeof computeWeightedScore>[0], byRequirements: boolean): OfferMatch {
    const plain = computeMatchScore(input.all, input.cvKeywordIds);
    return { score: byRequirements ? computeWeightedScore(input) : plain, plain };
}

/**
 * true si los dos números llegan al mínimo. Es lo que pide la aprobación automática: así el match nuevo nunca
 * aprueba sola una oferta que el de siempre no habría aprobado.
 */
export const matchReaches = ({ score, plain }: OfferMatch, minimum: number): boolean =>
    score !== null && plain !== null && Math.min(score, plain) >= minimum;
