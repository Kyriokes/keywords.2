import prisma from "@/lib/prisma";
import type { HealthCheckResult } from "./providers/types";
import type { ProviderState } from "./providerStatus";

const DEFAULT_SCORE = 100;
const MIN_SCORE = 10;
const MAX_SCORE = 200;
const REWARD_ACCEPT = 5;
const PENALTY_REJECT = 10;
const PENALTY_ERROR = 30;
const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
// Un 429 es el límite de pedidos de la key, no una caída: se espera lo que pida el proveedor o, si no lo
// dice, estos segundos (los límites suelen ser por minuto). Nunca más que la pausa de una caída.
const RATE_LIMIT_PAUSE_MS = 20_000;
const MIN_RATE_LIMIT_PAUSE_MS = 1_000;
// Puntos de score que un proveedor recupera por minuto después de un error: la penalización lo corre de la
// rotación mientras falla, pero no tiene que quedarle para siempre
const ERROR_RECOVERY_PER_MINUTE = 1;
const MAX_ERROR_LENGTH = 300;
// Un timeout aislado puede deberse a un prompt muy largo y no al proveedor: recién se lo pausa
// cuando junta esta cantidad seguidos (sin ninguna respuesta en el medio) dentro de la ventana
const TIMEOUTS_BEFORE_PAUSE = 2;
const TIMEOUT_STREAK_WINDOW_MS = 10 * 60 * 1000;

class ProviderManager {
    private static instance: ProviderManager;
    private stats: Map<string, ProviderState> = new Map();
    private timeoutStreaks: Map<string, { count: number; lastAt: number }> = new Map();
    // Lo que cada proveedor tiene descontado por errores y todavía no recuperó
    private errorDebts: Map<string, { points: number; at: number }> = new Map();
    private initialized = false;

    private constructor() {}

    public static getInstance(): ProviderManager {
        if (!ProviderManager.instance) {
            ProviderManager.instance = new ProviderManager();
            // Iniciar carga asíncrona de estadísticas (fire-and-forget)
            ProviderManager.instance.ensureInitialized().catch(err => {
                console.error("[ProviderManager] Error initializing stats:", err);
            });
        }
        return ProviderManager.instance;
    }

    private async ensureInitialized() {
        if (this.initialized) return;
        
        try {
            // Cargar estadísticas globales agregadas desde la BD
            const aggregated = await prisma.providerStats.groupBy({
                by: ['provider'],
                _sum: {
                    generated: true,
                    accepted: true,
                    rejected: true
                }
            });

            for (const stat of aggregated) {
                const providerId = stat.provider;
                const accepted = stat._sum.accepted || 0;
                const rejected = stat._sum.rejected || 0;
                const generated = stat._sum.generated || 0;

                // Calcular score inicial basado en histórico
                let score = DEFAULT_SCORE;
                score += (accepted * REWARD_ACCEPT);
                score -= (rejected * PENALTY_REJECT);
                
                // Clamp score
                score = Math.max(MIN_SCORE, Math.min(MAX_SCORE, score));

                // Actualizar estado en memoria
                const state = this.getOrCreate(providerId);
                state.score = score;
                state.totalAccepted = accepted;
                state.totalRejected = rejected;
                state.totalGenerated = generated;
                
                console.log(`[ProviderManager] Loaded stats for ${providerId}: Score=${score} (Accepted=${accepted}, Rejected=${rejected})`);
            }
        } catch (error) {
            console.error("[ProviderManager] Failed to load stats from DB:", error);
        }
        
        this.initialized = true;
    }

    private getOrCreate(id: string): ProviderState {
        if (!this.stats.has(id)) {
            this.stats.set(id, {
                score: DEFAULT_SCORE,
                cooldownUntil: null,
                totalGenerated: 0,
                totalAccepted: 0,
                totalRejected: 0,
                totalErrors: 0,
                lastOkAt: null,
                lastError: null,
                lastErrorAt: null
            });
        }
        return this.stats.get(id)!;
    }

    private errorDebt(id: string, now: number): number {
        const debt = this.errorDebts.get(id);
        if (!debt) return 0;
        const minutes = Math.max(0, now - debt.at) / 60_000;
        const remaining = debt.points - minutes * ERROR_RECOVERY_PER_MINUTE;
        if (remaining <= 0) {
            this.errorDebts.delete(id);
            return 0;
        }
        return remaining;
    }

    /** El score con el que se lo elige: el que le dieron los usuarios menos lo que todavía paga por errores. */
    private currentScore(id: string, now: number = Date.now()): number {
        return Math.max(MIN_SCORE, Math.round(this.getOrCreate(id).score - this.errorDebt(id, now)));
    }

    public selectProvider(candidates: string[], excludeIds: string[] = []): string | null {
        const available = candidates.filter(id => {
            if (excludeIds.includes(id)) return false;
            
            const state = this.getOrCreate(id);
            // Check cooldown
            if (state.cooldownUntil && Date.now() < state.cooldownUntil) {
                return false;
            }
            return true;
        });

        if (available.length === 0) return null;

        // Normalización de Pesos (1x - 2x Ratio)
        const weightedCandidates = available.map(id => {
            const score = this.currentScore(id);
            const weight = 1 + ((score - MIN_SCORE) / (MAX_SCORE - MIN_SCORE));
            return { id, weight };
        });

        // Weighted Random Selection
        const totalWeight = weightedCandidates.reduce((sum, item) => sum + item.weight, 0);
        let random = Math.random() * totalWeight;
        
        for (const item of weightedCandidates) {
            if (random < item.weight) {
                return item.id;
            }
            random -= item.weight;
        }

        return available[0]; // Fallback
    }

    public reportSuccess(id: string) {
        const state = this.getOrCreate(id);
        state.totalAccepted++;
        state.score = Math.min(state.score + REWARD_ACCEPT, MAX_SCORE);
    }

    public reportRejection(id: string) {
        const state = this.getOrCreate(id);
        state.totalRejected++;
        state.score = Math.max(state.score - PENALTY_REJECT, MIN_SCORE);
    }

    public reportFailure(id: string, error: string) {
        this.timeoutStreaks.delete(id);
        const state = this.pause(id, error);
        const now = Date.now();
        // La deuda no pasa de lo que el score puede bajar: desde el mínimo empieza a recuperarse enseguida
        const points = Math.min(this.errorDebt(id, now) + PENALTY_ERROR, Math.max(0, state.score - MIN_SCORE));
        this.errorDebts.set(id, { points, at: now });
        console.log(`[ProviderManager] Provider ${id} failed. Paused for 5min. Score: ${this.currentScore(id, now)}`);
    }

    /**
     * El proveedor rechazó el pedido porque la key llegó a su límite (429). Sale de la rotación solo el rato
     * que haga falta y sin bajarle el score: el límite lo puede agotar un solo usuario y no dice nada de su calidad.
     */
    public reportRateLimit(id: string, error: string, retryAfterMs: number | null) {
        const now = Date.now();
        const pauseMs = Math.min(Math.max(retryAfterMs ?? RATE_LIMIT_PAUSE_MS, MIN_RATE_LIMIT_PAUSE_MS), COOLDOWN_MS);
        const state = this.getOrCreate(id);
        state.totalErrors++;
        state.lastError = error.slice(0, MAX_ERROR_LENGTH);
        state.lastErrorAt = now;
        // Si ya estaba pausado por una caída real, esa pausa (más larga) sigue valiendo
        state.cooldownUntil = Math.max(state.cooldownUntil ?? 0, now + pauseMs);
        console.log(`[ProviderManager] Provider ${id} rate limited. Paused for ${Math.round(pauseMs / 1000)}s.`);
    }

    /**
     * El proveedor no contestó a tiempo. El primero solo queda anotado: la pausa vale para todos los
     * usuarios y un único pedido lento (por ejemplo, una oferta enorme) no alcanza para decir que está caído.
     */
    public reportTimeout(id: string, error: string) {
        const now = Date.now();
        const streak = this.timeoutStreaks.get(id);
        const count = streak && now - streak.lastAt < TIMEOUT_STREAK_WINDOW_MS ? streak.count + 1 : 1;

        if (count >= TIMEOUTS_BEFORE_PAUSE) {
            this.reportFailure(id, error);
            return;
        }

        this.timeoutStreaks.set(id, { count, lastAt: now });
        const state = this.getOrCreate(id);
        state.totalErrors++;
        state.lastError = error.slice(0, MAX_ERROR_LENGTH);
        state.lastErrorAt = now;
    }

    /**
     * Resultado de un ping manual del admin. Un fallo lo saca de rotación igual que un error real,
     * pero sin bajar el score; un éxito lo devuelve a la rotación sin esperar a que venza la pausa.
     */
    public reportPing(id: string, result: HealthCheckResult) {
        if (result.ok) {
            const state = this.getOrCreate(id);
            state.lastOkAt = Date.now();
            state.cooldownUntil = null;
        } else {
            this.pause(id, result.error ?? "Error desconocido");
        }
    }

    private pause(id: string, error: string): ProviderState {
        const state = this.getOrCreate(id);
        state.totalErrors++;
        state.lastError = error.slice(0, MAX_ERROR_LENGTH);
        state.lastErrorAt = Date.now();
        state.cooldownUntil = state.lastErrorAt + COOLDOWN_MS;
        return state;
    }

    public logGeneration(id: string) {
        this.timeoutStreaks.delete(id);
        const state = this.getOrCreate(id);
        state.totalGenerated++;
        state.lastOkAt = Date.now();
    }

    public getStats(id: string): ProviderState {
        return { ...this.getOrCreate(id), score: this.currentScore(id) };
    }
    
    // Persiste que un proveedor generó un resultado para este perfil
    public async persistGeneration(profileId: string, providerId: string) {
        try {
            await prisma.providerStats.upsert({
                where: {
                    profileId_provider: {
                        profileId,
                        provider: providerId
                    }
                },
                create: {
                    profileId,
                    provider: providerId,
                    generated: 1
                },
                update: { generated: { increment: 1 } }
            });
        } catch (error) {
            console.error(`[ProviderManager] Error persisting stats for ${providerId}:`, error);
        }
    }

    /**
     * Registra una aceptación o rechazo del usuario y ajusta el score del proveedor.
     * Solo cuenta si ese perfil tiene generaciones de ese proveedor todavía sin calificar,
     * así el ranking global no se puede inflar ni hundir con feedback inventado.
     */
    public async recordFeedback(profileId: string, providerId: string, type: 'accepted' | 'rejected'): Promise<boolean> {
        try {
            const stats = await prisma.providerStats.findUnique({
                where: {
                    profileId_provider: {
                        profileId,
                        provider: providerId
                    }
                }
            });
            if (!stats || stats.accepted + stats.rejected >= stats.generated) return false;

            // El where repite los contadores leídos: si otro request los cambió en el medio, no cuenta.
            const { count } = await prisma.providerStats.updateMany({
                where: { id: stats.id, accepted: stats.accepted, rejected: stats.rejected },
                data: type === 'accepted' ? { accepted: { increment: 1 } } : { rejected: { increment: 1 } }
            });
            if (count !== 1) return false;

            if (type === 'accepted') {
                this.reportSuccess(providerId);
            } else {
                this.reportRejection(providerId);
            }
            return true;
        } catch (error) {
            console.error(`[ProviderManager] Error recording feedback for ${providerId}:`, error);
            return false;
        }
    }
}

export const providerManager = ProviderManager.getInstance();
