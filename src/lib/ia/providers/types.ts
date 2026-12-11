export interface HealthCheckResult {
    ok: boolean;
    /** Qué falló, ya clasificado (describeProviderError): se muestra en el panel, nunca el mensaje crudo del SDK. */
    error?: string;
}

export interface GenerateOptions {
    /** Al abortarla el pedido al proveedor se corta: un pedido que ya nadie espera no tiene que seguir consumiendo. */
    signal?: AbortSignal;
}

export interface GenerateResult {
    text: string;
    /** El modelo llegó al máximo de tokens de salida: el texto quedó cortado. */
    truncated: boolean;
}

export interface AiProvider {
    id: string;
    name: string;
    generate(prompt: string, opts?: GenerateOptions): Promise<GenerateResult>;
    checkHealth(): Promise<HealthCheckResult>;
}
