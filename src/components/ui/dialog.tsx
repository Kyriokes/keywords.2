"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

interface DialogProps extends Omit<ComponentProps<"dialog">, "open"> {
  open: boolean;
  /**
   * Cómo puede cerrarlo el usuario: "any" también con un clic afuera, "closerequest" solo con
   * Esc o el gesto de volver, "none" solo desde los botones del diálogo. Safari no lo soporta
   * todavía: ahí Esc lo cierra siempre, así que el resguardo va en onCancel.
   */
  closedBy?: "any" | "closerequest" | "none";
}

/**
 * Modal nativo. El navegador ya deja inerte la página, encierra el foco, lo devuelve al botón
 * que lo abrió y lo cierra con Esc: no hace falta role="dialog" ni una trampa de foco a mano.
 *
 * Nombralo con aria-labelledby. El control que tiene que recibir el foco al abrir lleva
 * data-autofocus: React no escribe el atributo autofocus en el HTML, solo llama a focus() al
 * montar, y en ese momento el diálogo todavía está cerrado.
 */
export function Dialog({ open, closedBy, className, children, ...props }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      data-slot="dialog"
      className={cn("w-[calc(100%-2rem)] max-w-lg", className)}
      // closedby es nuevo y los tipos de React todavía no lo conocen
      {...(closedBy ? ({ closedby: closedBy } as object) : {})}
      {...props}
    >
      {children}
    </dialog>
  );
}
