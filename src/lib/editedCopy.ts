// La copia que edita el usuario de algo que ya está guardado. La página vuelve a mandar lo guardado con cada cambio, y
// puede haber cambiado en otro lado (otra pestaña, Claude): no se pisa lo que está escribiendo ni se le esconde lo nuevo.

export interface EditedCopy<T> {
    /** Lo guardado, hasta donde sabe esta pantalla. */
    saved: T;
    /** Lo que se ve y se edita. */
    value: T;
    /** Lo último que mandó la página: después de guardar puede seguir llegando lo de antes. */
    seen: T;
    /** Lo guardado cambió en otro lado con algo a medio escribir acá. */
    isOutdated: boolean;
}

type Same<T> = (a: T, b: T) => boolean;

export const startEdit = <T>(saved: T): EditedCopy<T> => ({ saved, value: saved, seen: saved, isOutdated: false });

export const isEdited = <T>(copy: EditedCopy<T>, same: Same<T>) => !same(copy.value, copy.saved);

/** Llegó `incoming` de la página. Devuelve la misma copia si no trae nada nuevo. */
export function receive<T>(copy: EditedCopy<T>, incoming: T, same: Same<T>): EditedCopy<T> {
    if (same(copy.seen, incoming)) return copy;
    if (same(copy.saved, incoming)) return { ...copy, seen: incoming };
    if (!isEdited(copy, same)) return startEdit(incoming);
    return { ...copy, saved: incoming, seen: incoming, isOutdated: !same(copy.value, incoming) };
}

/** El usuario cambió lo que se ve. */
export const edit = <T>(copy: EditedCopy<T>, value: T, same: Same<T>): EditedCopy<T> => ({
    ...copy,
    value,
    isOutdated: copy.isOutdated && !same(value, copy.saved),
});

/** Esta pantalla guardó `saved`. Lo que se haya escrito mientras tanto sigue sin guardar. */
export const markSaved = <T>(copy: EditedCopy<T>, saved: T): EditedCopy<T> => ({ ...copy, saved, isOutdated: false });
