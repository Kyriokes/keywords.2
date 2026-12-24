import { useState, useSyncExternalStore } from "react";
import { localTimeZone } from "./zonedTime";

const noSubscription = () => () => {};

/** false en el servidor y al hidratar: lo que depende de la zona horaria del usuario se dibuja recién después. */
export const useHydrated = () => useSyncExternalStore(noSubscription, () => true, () => false);

export interface Clock {
    timeZone: string;
    now: Date;
}

/** La zona del navegador y la hora a la que se abrió la pantalla; undefined mientras no se sepan. */
export function useClock(): Clock | undefined {
    const hydrated = useHydrated();
    const [clock] = useState<Clock>(() => ({ timeZone: localTimeZone(), now: new Date() }));
    return hydrated ? clock : undefined;
}
