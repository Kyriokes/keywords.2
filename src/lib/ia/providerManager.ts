import prisma from "@/lib/prisma";
import type { HealthCheckResult } from "./providers/types";
import type { ProviderState } from "./providerStatus";

const DEFAULT_SCORE = 100;
const MIN_SCORE = 10;
const MAX_SCORE = 200;
// Un rechazo pesa el doble que una aceptación
const REWARD_ACCEPT = 5;
const PENALTY_REJECT = 10;
// Votos netos con los que la opinión de un perfil sobre un proveedor llega a su tope (dos aceptaciones o un rechazo)
const MAX_PROFILE_SWING = 10;
// Perfiles neutrales que se suponen de entrada: con pocos votantes el score se mueve poco
const PRIOR_PROFILES = 5;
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

/**
 * Lo que un perfil opina de un proveedor, entre -1 y 1. Está acotado a propósito: el score es de todos, y una
 * sola cuenta que rechaza cada una de sus generaciones no tiene que pesar más que una que rechazó una vez.
 */
function profileOpinion(accepted: number, rejected: number): number {
    const net = accepted * REWARD_ACCEPT - rejected * PENALTY_REJECT;
    return Math.max(-1, Math.min(1, net / MAX_PROFILE_SWING));
}

/**
 * Score según la proporción de perfiles conformes (`sum` es la suma de sus opiniones). Al ser una proporción
 * y no una suma de votos, el uso normal no lo clava en el máximo y el historial no se acumula sin límite.
 */
function scoreFromOpinions(sum: number, voters: number): number {
    const rate = sum / (voters + PRIOR_PROFILES);
    const range = rate >= 0 ? MAX_SCORE - DEFAULT_SCORE : DEFAULT_SCORE - MIN_SCORE;
    return Math.round(DEFAULT_SCORE + rate * range);
}

class ProviderManager {
    private static instance: ProviderManager;
    private stats: Map<string, ProviderState> = new Map();
    private timeoutStreaks: Map<string, { count: number; lastAt: number }> = new Map();
    // Lo que cada proveedor tiene descontado por errores y todavía no recuperó
    private errorDebts: Map<string, { points: number; at: number }> = new Map();
    // Por proveedor: la suma de las opiniones de los perfiles que lo calificaron y cuántos son
    private opinions: Map<string, { sum: number; voters: number }> = new Map();
    private initialized = false;
    private loading: Promise<void> = Promise.resolve();

    private constructor() {}

    public static getInstance(): ProviderManager {
        if (!ProviderManager.instance) {
            ProviderManager.instance = new ProviderManager();
            // Iniciar carga asíncrona de estadísticas (fire-and-forget)
            ProviderManager.instance.loading = ProviderManager.instance.ensureInitialized().catch(err => {
                console.error("[ProviderManager] Error initializing stats:", err);
            });
        }
        return ProviderManager.instance;
    }

    /** Se resuelve cuando terminó de leer el historial de la base (haya salido bien o no). */
    public whenLoaded(): Promise<void> {
        return this.loading;
    }

    private async ensureInitialized() {
        if (this.initialized) return;
        
        try {
            // Cada fila es de un perfil. Se agrupan las que tienen los mismos contadores: la base devuelve pocas
            // filas y la opinión de cada perfil se puede acotar acá, que con la suma global de votos no se podía.
            const groups = await prisma.providerStats.groupBy({
                by: ['provider', 'accepted', 'rejected'],
                _count: { _all: true },
                _sum: { generated: true }
            });

            const totals = new Map<string, { generated: number; accepted: number; rejected: number; sum: number; voters: number }>();
            for (const group of groups) {
                const profiles = group._count._all;
                const total = totals.get(group.provider) ?? { generated: 0, accepted: 0, rejected: 0, sum: 0, voters: 0 };
                total.generated += group._sum.generated || 0;
                total.accepted += group.accepted * profiles;
                total.rejected += group.rejected * profiles;
                if (group.accepted + group.rejected > 0) {
                    total.sum += profileOpinion(group.accepted, group.rejected) * profiles;
                    total.voters += profiles;
                }
                totals.set(group.provider, total);
            }

            for (const [providerId, total] of totals) {
                const score = scoreFromOpinions(total.sum, total.voters);
                this.opinions.set(providerId, { sum: total.sum, voters: total.voters });

                // Actualizar estado en memoria
                const state = this.getOrCreate(providerId);
                state.score = score;
                state.totalAccepted = total.accepted;
                state.totalRejected = total.rejected;
                state.totalGenerated = total.generated;

                console.log(`[ProviderManager] Loaded stats for ${providerId}: Score=${score} (Accepted=${total.accepted}, Rejected=${total.rejected})`);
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

    /**
     * Suma al score el voto que un perfil acaba de guardar. `before` son sus contadores antes de ese voto:
     * lo que mueve el score es cuánto cambió la opinión (acotada) de ese perfil, no el voto suelto.
     */
    private applyVote(id: string, type: 'accepted' | 'rejected', before: { accepted: number; rejected: number }) {
        const accepted = before.accepted + (type === 'accepted' ? 1 : 0);
        const rejected = before.rejected + (type === 'rejected' ? 1 : 0);

        const opinion = this.opinions.get(id) ?? { sum: 0, voters: 0 };
        opinion.sum += profileOpinion(accepted, rejected) - profileOpinion(before.accepted, before.rejected);
        if (before.accepted + before.rejected === 0) opinion.voters++;
        this.opinions.set(id, opinion);

        const state = this.getOrCreate(id);
        if (type === 'accepted') state.totalAccepted++;
        else state.totalRejected++;
        state.score = scoreFromOpinions(opinion.sum, opinion.voters);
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
     * Solo cuenta si ese perfil tiene generaciones de ese proveedor todavía sin calificar (un voto por cada
     * generación real, que no se puede repetir), y lo que un perfil mueve el score de todos está acotado
     * (ver profileOpinion): así el ranking global no se puede inflar ni hundir desde una cuenta.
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

            this.applyVote(providerId, type, { accepted: stats.accepted, rejected: stats.rejected });
            return true;
        } catch (error) {
            console.error(`[ProviderManager] Error recording feedback for ${providerId}:`, error);
            return false;
        }
    }
}

export const providerManager = ProviderManager.getInstance();
