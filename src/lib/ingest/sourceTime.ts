// Cuánto pueden tardar las fuentes que hacen muchos pedidos (Bumeran y HiringRoom).

/** Lo que puede tardar una fuente entera, tenga o no un tope la búsqueda. */
const TIME_BUDGET_MS = 50_000;
/** Lo que la búsqueda necesita después de las fuentes para evaluar y guardar, si tiene un tope de tiempo. */
const AFTER_SOURCES_MS = 15_000;

/** Hasta cuándo puede pedir una fuente que empieza en `start`; `deadline` es cuándo se le corta el tiempo a la búsqueda. */
export const sourceEnd = (start: number, deadline = Infinity) => Math.min(start + TIME_BUDGET_MS, deadline - AFTER_SOURCES_MS);
