"use client";

import { useId, type SyntheticEvent } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** Borra o descarta algo: el botón se pinta de rojo y el foco arranca en Cancelar. */
  destructive?: boolean;
}

interface ConfirmRequest extends ConfirmOptions {
  resolve: (confirmed: boolean) => void;
}

const useConfirmStore = create<{ request: ConfirmRequest | null }>(() => ({ request: null }));

/**
 * Reemplazo de window.confirm() con el estilo de la app. Resuelve true solo si el usuario
 * eligió confirmar; Esc, el gesto de volver o Cancelar resuelven false.
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    // Si ya había una pregunta abierta, queda respondida como "no"
    useConfirmStore.getState().request?.resolve(false);
    useConfirmStore.setState({ request: { ...options, resolve } });
  });
}

/** Se monta una sola vez, en el layout raíz. */
export function ConfirmDialog() {
  const request = useConfirmStore((state) => state.request);
  const titleId = useId();
  const descriptionId = useId();

  const handleClose = (event: SyntheticEvent<HTMLDialogElement>) => {
    const dialog = event.currentTarget;
    // Esc no deja valor, y algunos navegadores conservan el de la vez anterior: se limpia siempre
    const confirmed = dialog.returnValue === "confirm";
    dialog.returnValue = "";
    const { request } = useConfirmStore.getState();
    // Primero se dibuja cerrado y después se responde: quien preguntó puede hacer otra pregunta enseguida, y si las dos
    // cosas llegan juntas el diálogo no se entera de que se cerró y la segunda no aparece nunca
    flushSync(() => useConfirmStore.setState({ request: null }));
    request?.resolve(confirmed);
  };

  return (
    <Dialog
      open={request !== null}
      onClose={handleClose}
      aria-labelledby={titleId}
      aria-describedby={request?.description ? descriptionId : undefined}
      className="max-w-md"
    >
      {request && (
        <form method="dialog" className="space-y-4 rounded-xl border bg-card p-6 text-card-foreground shadow-lg">
          <h2 id={titleId} className="text-lg font-semibold">
            {request.title}
          </h2>
          {request.description && (
            <p id={descriptionId} className="text-sm text-muted-foreground">
              {request.description}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="submit" value="cancel" variant="outline" data-autofocus={request.destructive ? "" : undefined}>
              {request.cancelLabel ?? "Cancelar"}
            </Button>
            <Button
              type="submit"
              value="confirm"
              variant={request.destructive ? "destructive" : "default"}
              data-autofocus={request.destructive ? undefined : ""}
            >
              {request.confirmLabel}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
