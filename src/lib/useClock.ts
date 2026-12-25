import { createContext, useContext, useState, useSyncExternalStore } from "react";
import { localTimeZone } from "./zonedTime";

const noSubscription = () => () => {};

/** false en el servidor y al hidratar: lo que depende de la zona horaria del usuario se dibuja recién después. */
export const useHydrated = () => useSyncExternalStore(noSubscription, () => true, () => false);

export interface Clock {
    timeZone: string;
    now: Date;
}

/** Cuándo armó el servidor los datos que se están viendo, en texto ISO. */
export const LoadedAtContext = createContext<string | null>(null);

/**
 * La zona del navegador y la hora de lo que se ve: la de cuando se abrió la pantalla o, si después llegaron datos
 * nuevos, la de esos. undefined mientras no se sepan.
 */
export function useClock(): Clock | undefined {
    const hydrated = useHydrated();
    const loadedAt = useContext(LoadedAtContext);
    const [{ timeZone, openedAt }] = useState(() => ({ timeZone: localTimeZone(), openedAt: Date.now() }));
    return hydrated ? { timeZone, now: new Date(Math.max(openedAt, loadedAt ? Date.parse(loadedAt) : 0)) } : undefined;
}
