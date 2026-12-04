import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const tx = vi.hoisted(() => ({ $executeRaw: vi.fn() }));
const db = vi.hoisted(() => ({ $transaction: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { PROFILE_LOCK_MAX_WAIT_MS, PROFILE_LOCK_TIMEOUT_MS, withProfileLock } from "./profileLock";

beforeEach(() => {
    vi.clearAllMocks();
    tx.$executeRaw.mockResolvedValue(1);
    db.$transaction.mockImplementation((run: (client: typeof tx) => Promise<unknown>) => run(tx));
});

describe("withProfileLock", () => {
    it("toma el candado del perfil antes de correr la función y devuelve su resultado", async () => {
        const order: string[] = [];
        tx.$executeRaw.mockImplementation(async () => {
            order.push("lock");
            return 1;
        });

        const result = await withProfileLock("profile-1", async (client) => {
            order.push("fn");
            expect(client).toBe(tx);
            return 42;
        });

        expect(result).toBe(42);
        expect(order).toEqual(["lock", "fn"]);
    });

    it("pide el candado con el id como parámetro, no pegado al texto", async () => {
        await withProfileLock("perfil'; DROP TABLE x; --", async () => null);

        expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
        const [strings, ...values] = tx.$executeRaw.mock.calls[0];
        expect((strings as string[]).join("?")).toBe("SELECT pg_advisory_xact_lock(hashtext(?))");
        expect(values).toEqual(["perfil'; DROP TABLE x; --"]);
    });

    it("abre la transacción con espera y duración máximas", async () => {
        await withProfileLock("profile-1", async () => null);

        expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
            maxWait: PROFILE_LOCK_MAX_WAIT_MS,
            timeout: PROFILE_LOCK_TIMEOUT_MS,
        });
    });

    it("si la función falla el error sale tal cual, para que la transacción se deshaga", async () => {
        await expect(
            withProfileLock("profile-1", async () => {
                throw new Error("tope alcanzado");
            }),
        ).rejects.toThrow("tope alcanzado");
    });

    it("si no se consigue el candado la función no corre", async () => {
        tx.$executeRaw.mockRejectedValue(new Error("lock timeout"));
        const fn = vi.fn();

        await expect(withProfileLock("profile-1", fn)).rejects.toThrow("lock timeout");
        expect(fn).not.toHaveBeenCalled();
    });
});
