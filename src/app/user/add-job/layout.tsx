import type { Metadata } from "next";

// La página es un componente de cliente y no puede declarar su título: lo hace este layout
export const metadata: Metadata = { title: "Agregar postulación" };

// El análisis de la oferta espera a la IA hasta 50 s (TOTAL_TIMEOUT_MS): la acción necesita más que eso
// para llegar a responder, y a devolver el análisis descontado cuando ningún proveedor contesta
export const maxDuration = 60;

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
