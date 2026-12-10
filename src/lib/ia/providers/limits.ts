/**
 * Lo que se espera a un proveedor antes de pasar al siguiente. Los SDK por defecto esperan minutos y
 * reintentan solos: cada cliente se crea con este tope y sin reintentos, así el único que reintenta es postToMcp.
 */
export const PROVIDER_TIMEOUT_MS = 30_000;
