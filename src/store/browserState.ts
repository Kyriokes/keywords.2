import { claimAppStorage, clearAppStorage } from '@/lib/browserStorage';
import { forgetPersistentState } from '@/lib/usePersistentState';
import { useStatsStore } from '@/store/statsStore';

// Une el almacenamiento del navegador con lo que las pantallas ya tienen leído en memoria.

/** Lo que las pantallas ya leyeron del navegador vuelve a su valor inicial. */
function resetLoadedState() {
  forgetPersistentState();
  useStatsStore.setState({ providerStats: {} });
}

/** Al entrar con una cuenta: si lo guardado en el navegador era de otra, se descarta. */
export function claimBrowserStorage(userId: string) {
  try {
    if (claimAppStorage(window.localStorage, userId)) resetLoadedState();
  } catch {
    // Sin almacenamiento (modo privado, bloqueado) no hay nada guardado de otra cuenta
  }
}

/** Al cerrar sesión: no queda nada de esta cuenta para quien use el navegador después. */
export function clearBrowserStorage() {
  resetLoadedState();
  try {
    clearAppStorage(window.localStorage);
  } catch {
    // Sin almacenamiento no hay nada que borrar
  }
}
