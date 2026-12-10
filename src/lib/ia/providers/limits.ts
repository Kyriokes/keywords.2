import { LIMITS } from "@/lib/validation";

/**
 * Lo que se espera a un proveedor antes de pasar al siguiente. Los SDK por defecto esperan minutos y
 * reintentan solos: cada cliente se crea con este tope y sin reintentos, así el único que reintenta es postToMcp.
 */
export const PROVIDER_TIMEOUT_MS = 30_000;

/**
 * Máximo de tokens de salida que se le pide a cada proveedor. Sale de la respuesta más larga que se acepta:
 * un análisis con LIMITS.applicationKeywords keywords (unos 24 tokens por cada una, con margen) más el puesto.
 * Con un tope fijo más chico, una oferta con muchas tecnologías volvía con el JSON cortado.
 */
export const MAX_OUTPUT_TOKENS = 256 + LIMITS.applicationKeywords * 24;
