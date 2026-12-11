export interface AiKeyword {
    nombre: string;
    cantidad: number;
    /** false si el término todavía no está en el diccionario. Ausente si no se pudo consultar. */
    verificada?: boolean;
}

export interface AiResponse {
    palabrasClave: AiKeyword[];
    puesto?: string;
    /** Rol estandarizado y nivel que el diccionario deduce de `puesto`. */
    rol?: string;
    seniority?: string;
    provider?: string;
}

export interface McpOptions {
    excludeProviders?: string[];
    /**
     * Para quien necesita el texto entero (un JSON): una respuesta cortada por el máximo de tokens cuenta como
     * intento fallido y se prueba con otro proveedor. Sin esto se entrega cortada, que a una carta le sirve igual.
     */
    rejectTruncated?: boolean;
}

// Los errores esperados viajan como valor de retorno: en producción Next oculta
// el mensaje de los errores lanzados por una server action.
export type ProcessJobResult =
    | { ok: true; data: AiResponse }
    | { ok: false; code: "QUOTA_EXCEEDED"; usedToday: number; limit: number; resetsAt: Date }
    // RATE_LIMITED: demasiados intentos seguidos del mismo usuario; no se llamó a la IA ni se cobró
    // AI_TRUNCATED: la respuesta no entró en el máximo de salida de ningún proveedor; el análisis se devolvió
    // AI_INVALID: la IA respondió algo que no es el JSON pedido; el análisis queda cobrado
    | { ok: false; code: "UNAUTHENTICATED" | "INVALID_INPUT" | "AI_SERVICE_UNAVAILABLE" | "RATE_LIMITED" | "AI_TRUNCATED" | "AI_INVALID" };
