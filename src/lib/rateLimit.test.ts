import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), rateLimitBucket: { deleteMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { hasReachedLimit, isRateLimited, isRateLimitedShared, trackedKeys } from "./rateLimit";

beforeEach(() => {
    vi.clearAllMocks();
    db.$queryRaw.mockResolvedValue([{ count: 1 }]);
    db.rateLimitBucket.deleteMany.mockResolvedValue({ count: 0 });
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("isRateLimited", () => {
    it("deja pasar hasta el máximo dentro de la ventana", () => {
        expect(isRateLimited("a", 2, 60_000)).toBe(false);
        expect(isRateLimited("a", 2, 60_000)).toBe(false);
        expect(isRateLimited("a", 2, 60_000)).toBe(true);
    });

    it("un pedido puede costar varios lugares: un lote de diez mensajes cuenta como diez", () => {
        expect(isRateLimited("lote", 12, 60_000, 10)).toBe(false);
        expect(isRateLimited("lote", 12, 60_000, 3)).toBe(true);
        expect(isRateLimited("lote", 12, 60_000, 2)).toBe(false);
    });

    it("olvida las claves que ya no tienen pedidos recientes", () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        for (let i = 0; i < 50; i++) isRateLimited(`viejo-${i}`, 5, 1_000);

        vi.setSystemTime(10 * 60_000);
        isRateLimited("nuevo", 5, 1_000);

        expect(trackedKeys().filter((key) => key.startsWith("viejo-"))).toEqual([]);
    });
});

describe("hasReachedLimit", () => {
    it("dice si la clave ya gastó su cupo sin anotar un pedido", () => {
        expect(hasReachedLimit("solo-fallos", 2, 60_000)).toBe(false);
        isRateLimited("solo-fallos", 2, 60_000);
        expect(hasReachedLimit("solo-fallos", 2, 60_000)).toBe(false);
        isRateLimited("solo-fallos", 2, 60_000);

        // Consultar no gasta: se puede preguntar las veces que haga falta
        for (let i = 0; i < 5; i++) expect(hasReachedLimit("solo-fallos", 2, 60_000)).toBe(true);
        expect(hasReachedLimit("otra-clave", 2, 60_000)).toBe(false);
    });

    it("se libera cuando los pedidos anotados salen de la ventana", () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000_000);
        isRateLimited("ventana", 1, 60_000);
        expect(hasReachedLimit("ventana", 1, 60_000)).toBe(true);

        vi.setSystemTime(1_000_000 + 60_000);
        expect(hasReachedLimit("ventana", 1, 60_000)).toBe(false);
    });
});

describe("isRateLimitedShared", () => {
    it("cuenta en la base con una sola sentencia y los valores como parámetros", async () => {
        db.$queryRaw.mockResolvedValue([{ count: 1 }]);

        expect(await isRateLimitedShared("mcp:token-1", 5, 60_000)).toBe(false);

        expect(db.$queryRaw).toHaveBeenCalledTimes(1);
        const [strings, ...values] = db.$queryRaw.mock.calls[0];
        const sql = (strings as string[]).join("?");
        expect(sql).toContain('INSERT INTO "RateLimitBucket"');
        expect(sql).toContain('ON CONFLICT ("key") DO UPDATE');
        expect(sql).toContain('RETURNING "count"');
        // La clave viaja como parámetro, nunca pegada al texto de la consulta
        expect(sql).not.toContain("mcp:token-1");
        expect(values).toEqual(["mcp:token-1", 60_000]);
    });

    it("deja pasar hasta el límite y frena a partir del siguiente", async () => {
        db.$queryRaw.mockResolvedValueOnce([{ count: 3 }]);
        expect(await isRateLimitedShared("justo", 3, 60_000)).toBe(false);

        db.$queryRaw.mockResolvedValueOnce([{ count: 4 }]);
        expect(await isRateLimitedShared("justo", 3, 60_000)).toBe(true);
    });

    it("entiende el contador aunque la base lo devuelva como bigint", async () => {
        db.$queryRaw.mockResolvedValueOnce([{ count: BigInt(9) }]);
        expect(await isRateLimitedShared("grande", 3, 60_000)).toBe(true);
    });

    it("la ventana siempre viaja como milisegundos enteros", async () => {
        await isRateLimitedShared("fraccion", 3, 1_500.4);
        expect(db.$queryRaw.mock.calls[0].slice(1)).toEqual(["fraccion", 1_501]);
    });

    it("si la base falla cuenta en memoria: ni deja pasar todo ni tumba el pedido", async () => {
        db.$queryRaw.mockRejectedValue(new Error("sin conexión"));

        expect(await isRateLimitedShared("caida", 2, 60_000)).toBe(false);
        expect(await isRateLimitedShared("caida", 2, 60_000)).toBe(false);
        expect(await isRateLimitedShared("caida", 2, 60_000)).toBe(true);
    });

    it("si la base responde sin filas también cae al contador en memoria", async () => {
        db.$queryRaw.mockResolvedValue([]);

        expect(await isRateLimitedShared("vacia", 1, 60_000)).toBe(false);
        expect(await isRateLimitedShared("vacia", 1, 60_000)).toBe(true);
    });

    it("borra las filas vencidas a lo sumo una vez por minuto", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
        await isRateLimitedShared("limpieza", 5, 60_000);
        expect(db.rateLimitBucket.deleteMany).toHaveBeenCalledTimes(1);
        // Con margen, por si el reloj de la base y el de la instancia no coinciden
        expect(db.rateLimitBucket.deleteMany).toHaveBeenCalledWith({
            where: { resetAt: { lt: new Date("2029-12-31T23:59:00Z") } },
        });

        vi.setSystemTime(new Date("2030-01-01T00:00:30Z"));
        await isRateLimitedShared("limpieza", 5, 60_000);
        expect(db.rateLimitBucket.deleteMany).toHaveBeenCalledTimes(1);

        vi.setSystemTime(new Date("2030-01-01T00:01:01Z"));
        await isRateLimitedShared("limpieza", 5, 60_000);
        expect(db.rateLimitBucket.deleteMany).toHaveBeenCalledTimes(2);
    });

    it("que falle la limpieza no cambia la respuesta", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2031-01-01T00:00:00Z"));
        db.rateLimitBucket.deleteMany.mockRejectedValue(new Error("timeout"));
        db.$queryRaw.mockResolvedValue([{ count: 7 }]);

        expect(await isRateLimitedShared("limpieza-rota", 5, 60_000)).toBe(true);
        expect(db.rateLimitBucket.deleteMany).toHaveBeenCalledTimes(1);
    });
});
