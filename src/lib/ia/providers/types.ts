export interface HealthCheckResult {
    ok: boolean;
    error?: string;
}

export interface GenerateOptions {
    /** Al abortarla el pedido al proveedor se corta: un pedido que ya nadie espera no tiene que seguir consumiendo. */
    signal?: AbortSignal;
}

export interface AiProvider {
    id: string;
    name: string;
    generate(prompt: string, opts?: GenerateOptions): Promise<string>;
    checkHealth(): Promise<HealthCheckResult>;
}
