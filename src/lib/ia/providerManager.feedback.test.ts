import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; profileId: string; provider: string; generated: number; accepted: number; rejected: number };

// La tabla ProviderStats en memoria, con las tres consultas que usa el manager
const table = vi.hoisted(() => ({ rows: [] as unknown[] }));
const rows = () => table.rows as Row[];

vi.mock("@/lib/prisma", () => ({
    default: {
        providerStats: {
            // Agrupa por proveedor y por los dos contadores, como lo pide el manager
            groupBy: vi.fn(async () => {
                const groups = new Map<string, { provider: string; accepted: number; rejected: number; _count: { _all: number }; _sum: { generated: number } }>();
                for (const row of table.rows as Row[]) {
                    const key = `${row.provider}|${row.accepted}|${row.rejected}`;
                    const group = groups.get(key) ?? { provider: row.provider, accepted: row.accepted, rejected: row.rejected, _count: { _all: 0 }, _sum: { generated: 0 } };
                    group._count._all++;
                    group._sum.generated += row.generated;
                    groups.set(key, group);
                }
                return Array.from(groups.values());
            }),
            findUnique: vi.fn(async ({ where }: { where: { profileId_provider: { profileId: string; provider: string } } }) => {
                const { profileId, provider } = where.profileId_provider;
                const row = (table.rows as Row[]).find((candidate) => candidate.profileId === profileId && candidate.provider === provider);
                return row ? { ...row } : null;
            }),
            updateMany: vi.fn(async ({ where, data }: { where: { id: string; accepted: number; rejected: number }; data: { accepted?: { increment: number }; rejected?: { increment: number } } }) => {
                const row = (table.rows as Row[]).find((candidate) => candidate.id === where.id && candidate.accepted === where.accepted && candidate.rejected === where.rejected);
                if (!row) return { count: 0 };
                row.accepted += data.accepted?.increment ?? 0;
                row.rejected += data.rejected?.increment ?? 0;
                return { count: 1 };
            }),
        },
    },
}));

const stats = (profileId: string, provider: string, generated: number, accepted = 0, rejected = 0): Row => ({
    id: `${profileId}-${provider}`,
    profileId,
    provider,
    generated,
    accepted,
    rejected,
});

/** Un manager recién arrancado, que ya terminó de leer el historial de la base. */
async function startManager() {
    vi.resetModules();
    const { providerManager } = await import("./providerManager");
    await providerManager.whenLoaded();
    return providerManager;
}

beforeEach(() => {
    table.rows = [];
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("score de un proveedor según el historial de votos", () => {
    it("sin votos arranca en el valor por defecto", async () => {
        table.rows = [stats("p1", "groq", 5)];

        expect((await startManager()).getStats("groq").score).toBe(100);
    });

    it("un perfil que rechazó 140 veces pesa lo mismo que uno que rechazó una", async () => {
        table.rows = [stats("p1", "groq", 140, 0, 140)];
        const many = (await startManager()).getStats("groq");
        table.rows = [stats("p1", "groq", 140, 0, 1)];
        const once = (await startManager()).getStats("groq");

        expect(many.score).toBe(once.score);
        expect(many.score).toBeLessThan(100);
        // Una sola cuenta no lo deja en el mínimo
        expect(many.score).toBeGreaterThan(50);
        // Los totales siguen mostrando todo lo que pasó
        expect(many.totalRejected).toBe(140);
        expect(many.totalGenerated).toBe(140);
    });

    it("muchos perfiles conformes no lo dejan clavado en el máximo: el score es una proporción, no una suma", async () => {
        table.rows = Array.from({ length: 40 }, (_, i) => stats(`p${i}`, "groq", 10, 6, 0));
        const allHappy = (await startManager()).getStats("groq").score;
        table.rows = [...Array.from({ length: 30 }, (_, i) => stats(`p${i}`, "groq", 10, 6, 0)), ...Array.from({ length: 10 }, (_, i) => stats(`q${i}`, "groq", 10, 0, 3))];
        const someUnhappy = (await startManager()).getStats("groq").score;

        expect(allHappy).toBeGreaterThan(150);
        expect(allHappy).toBeLessThan(200);
        expect(someUnhappy).toBeLessThan(allHappy);
        expect(someUnhappy).toBeGreaterThan(100);
    });

    it("cada proveedor se calcula con sus propios votos", async () => {
        table.rows = [stats("p1", "groq", 3, 2, 0), stats("p1", "gemini", 3, 0, 1)];
        const manager = await startManager();

        expect(manager.getStats("groq").score).toBeGreaterThan(100);
        expect(manager.getStats("gemini").score).toBeLessThan(100);
    });
});

describe("providerManager.recordFeedback", () => {
    it("un perfil que rechaza todas sus generaciones mueve el score global una sola vez", async () => {
        table.rows = [stats("p1", "groq", 20)];
        const manager = await startManager();

        expect(await manager.recordFeedback("p1", "groq", "rejected")).toBe(true);
        const afterFirst = manager.getStats("groq").score;
        for (let i = 0; i < 19; i++) expect(await manager.recordFeedback("p1", "groq", "rejected")).toBe(true);

        expect(afterFirst).toBeLessThan(100);
        expect(manager.getStats("groq").score).toBe(afterFirst);
        // Los votos quedan guardados igual: lo acotado es cuánto mueven el score de todos
        expect(rows()[0].rejected).toBe(20);
        expect(manager.getStats("groq").totalRejected).toBe(20);
    });

    it("el voto de otro perfil sí se suma", async () => {
        table.rows = [stats("p1", "groq", 5), stats("p2", "groq", 5)];
        const manager = await startManager();
        await manager.recordFeedback("p1", "groq", "rejected");
        const one = manager.getStats("groq").score;

        await manager.recordFeedback("p2", "groq", "rejected");

        expect(manager.getStats("groq").score).toBeLessThan(one);
    });

    it("una aceptación sube el score y un rechazo posterior del mismo perfil la compensa", async () => {
        table.rows = [stats("p1", "groq", 5)];
        const manager = await startManager();

        await manager.recordFeedback("p1", "groq", "accepted");
        expect(manager.getStats("groq").score).toBeGreaterThan(100);
        await manager.recordFeedback("p1", "groq", "rejected");
        expect(manager.getStats("groq").score).toBeLessThan(100);
    });

    it("sin una generación de ese proveedor pendiente de calificar, el voto no cuenta ni mueve el score", async () => {
        table.rows = [stats("p1", "groq", 1, 1, 0)];
        const manager = await startManager();
        const before = manager.getStats("groq").score;

        expect(await manager.recordFeedback("p1", "groq", "rejected")).toBe(false);
        expect(await manager.recordFeedback("p1", "gemini", "rejected")).toBe(false);

        expect(manager.getStats("groq").score).toBe(before);
        expect(manager.getStats("gemini").score).toBe(100);
        expect(rows()[0].rejected).toBe(0);
    });

    it("el score en vivo es el mismo que se calcula al reiniciar con esos votos", async () => {
        table.rows = [stats("p1", "groq", 9), stats("p2", "groq", 9), stats("p3", "groq", 9)];
        const live = await startManager();
        for (const [profile, type] of [["p1", "accepted"], ["p1", "accepted"], ["p2", "rejected"], ["p3", "accepted"], ["p2", "rejected"], ["p1", "rejected"]] as const) {
            await live.recordFeedback(profile, "groq", type);
        }

        const restarted = await startManager();

        expect(live.getStats("groq").score).toBe(restarted.getStats("groq").score);
    });
});
