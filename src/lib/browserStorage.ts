// Lo que la app guarda en el navegador (preferencias de las pantallas y contadores de uso de IA) es de la
// cuenta que lo guardó. En un navegador compartido, lo que ocultó o contó una persona no tiene que aparecerle
// a la siguiente: el navegador anota de qué cuenta son los datos y se vacía cuando entra otra o se cierra sesión.
// Sin React ni stores: recibe el almacenamiento, así se puede probar.

const APP_PREFIX = "keywords:";
// Nombre con el que el store de estadísticas guarda sus contadores (src/store/statsStore.ts)
const STATS_KEY = "stats-storage";
const OWNER_KEY = `${APP_PREFIX}owner`;

type AppStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

/** Borra todo lo que la app guardó en este navegador, y nada de lo que guardaron otras. */
export function clearAppStorage(storage: AppStorage): void {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key !== null && (key.startsWith(APP_PREFIX) || key === STATS_KEY)) keys.push(key);
    }
    keys.forEach((key) => storage.removeItem(key));
}

/**
 * Deja el almacenamiento a nombre de `userId`. Si lo guardado era de otra cuenta, o no se sabe de cuál, se
 * vacía antes. Devuelve true si vació algo que la pantalla pudo haber leído ya.
 */
export function claimAppStorage(storage: AppStorage, userId: string): boolean {
    if (storage.getItem(OWNER_KEY) === userId) return false;
    clearAppStorage(storage);
    storage.setItem(OWNER_KEY, userId);
    return true;
}
