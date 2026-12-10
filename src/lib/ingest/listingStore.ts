import type { AtsListing } from "./sources";

/**
 * Lo que respondió un portal o una empresa hace poco, guardado por un rato para no volver a pedirlo en cada
 * "Probar filtros". Vive en la memoria del proceso: lo comparten las pruebas que atiende la misma instancia, no
 * todas (para eso haría falta guardarlo en la base).
 */
export interface ListingStore {
    /** Lo guardado para esa clave, si no venció. */
    get(key: string): AtsListing | undefined;
    set(key: string, listing: AtsListing): void;
    /** Claves guardadas; solo para las pruebas. */
    size(): number;
}

interface Entry {
    listing: AtsListing;
    expiresAt: number;
    chars: number;
}

/** Tamaño aproximado de una lista: casi todo lo que pesa son las descripciones. */
function charsOf(listing: AtsListing): number {
    let chars = 0;
    for (const job of listing.jobs) chars += job.description.length + job.title.length + job.url.length + 200;
    return chars + (listing.openIds?.length ?? 0) * 40;
}

/**
 * Un caché con vencimiento y con tope de claves y de tamaño: las respuestas las arman los portales (y quien publica
 * en ellos), así que sin tope se llevarían la memoria. Cuando no entra algo nuevo, sale primero lo más viejo.
 */
export function createListingStore(options: { ttlMs: number; maxEntries: number; maxChars: number; now?: () => number }): ListingStore {
    const { ttlMs, maxEntries, maxChars } = options;
    const now = options.now ?? Date.now;
    // Un Map recuerda el orden en que se guardó cada clave: la primera es la más vieja
    const entries = new Map<string, Entry>();
    let total = 0;

    const remove = (key: string) => {
        const entry = entries.get(key);
        if (!entry) return;
        total -= entry.chars;
        entries.delete(key);
    };

    return {
        get(key) {
            const entry = entries.get(key);
            if (!entry) return undefined;
            if (entry.expiresAt <= now()) {
                remove(key);
                return undefined;
            }
            return entry.listing;
        },
        set(key, listing) {
            const time = now();
            remove(key);
            for (const [storedKey, entry] of entries) if (entry.expiresAt <= time) remove(storedKey);
            const chars = charsOf(listing);
            // Una lista que sola pasa del tope no se guarda: vaciar todo lo demás para hacerle lugar no ayuda a nadie
            if (chars > maxChars) return;
            for (const storedKey of entries.keys()) {
                if (entries.size < maxEntries && total + chars <= maxChars) break;
                remove(storedKey);
            }
            entries.set(key, { listing, expiresAt: time + ttlMs, chars });
            total += chars;
        },
        size: () => entries.size,
    };
}
