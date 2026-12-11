import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({
    agentToken: { count: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), revalidatePath: vi.fn() }));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { LIMITS } from "@/lib/validation";
import { createAgentToken, revokeAgentToken } from "./agent-token-actions";

beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    db.$transaction.mockImplementation(async (fn: (tx: typeof db) => Promise<unknown>) => fn(db));
    db.agentToken.count.mockResolvedValue(0);
    db.agentToken.create.mockImplementation(async ({ data }: { data: { name: string; prefix: string; expiresAt: Date } }) => ({
        id: "token-1",
        name: data.name,
        prefix: data.prefix,
        createdAt: new Date("2026-12-01T12:00:00Z"),
        expiresAt: data.expiresAt,
    }));
    db.agentToken.updateMany.mockResolvedValue({ count: 1 });
});

describe("createAgentToken", () => {
    it("devuelve el token una sola vez y guarda solo su hash, con el nombre recortado", async () => {
        const result = await createAgentToken("  Notebook personal  ");

        if (!result.ok) throw new Error(result.message);
        expect(result.data.token).toMatch(/^kw_/);
        expect(result.data.summary).toMatchObject({ id: "token-1", name: "Notebook personal", expired: false });
        const stored = db.agentToken.create.mock.calls[0][0].data;
        expect(stored.userId).toBe("user-1");
        expect(JSON.stringify(stored)).not.toContain(result.data.token);
    });

    it("sin nombre usa uno por defecto", async () => {
        const result = await createAgentToken("   ");

        expect(result).toMatchObject({ ok: true, data: { summary: { name: "Claude Code" } } });
    });

    it("cuenta y crea con un candado por usuario: dos pedidos simultáneos no pasan el máximo", async () => {
        await createAgentToken("Notebook");

        expect(db.$transaction).toHaveBeenCalledTimes(1);
        // El candado es del usuario de la sesión
        expect(db.$executeRaw.mock.calls[0].slice(1)).toEqual(["agent-tokens:user-1"]);
        const lock = db.$executeRaw.mock.invocationCallOrder[0];
        expect(lock).toBeLessThan(db.agentToken.count.mock.invocationCallOrder[0]);
        expect(lock).toBeLessThan(db.agentToken.create.mock.invocationCallOrder[0]);
    });

    it("con el máximo de tokens activos no crea otro", async () => {
        db.agentToken.count.mockResolvedValue(LIMITS.agentTokens);

        expect(await createAgentToken("Notebook")).toMatchObject({ ok: false, code: "LIMIT_REACHED" });
        expect(db.agentToken.count.mock.calls[0][0].where).toMatchObject({ userId: "user-1", revokedAt: null });
        expect(db.agentToken.create).not.toHaveBeenCalled();
    });

    it("rechaza un nombre que no es un texto, sin tocar la base", async () => {
        for (const name of [undefined, null, 7, { trim: "x" }, ["a"]]) {
            expect(await createAgentToken(name as never)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(db.agentToken.count).not.toHaveBeenCalled();
        expect(db.agentToken.create).not.toHaveBeenCalled();
    });
});

describe("revokeAgentToken", () => {
    it("revoca solo ese token del usuario de la sesión", async () => {
        await revokeAgentToken("token-1");

        expect(db.agentToken.updateMany.mock.calls[0][0].where).toEqual({ id: "token-1", userId: "user-1", revokedAt: null });
    });

    it("sin un id válido no revoca nada: sin id se revocarían todos", async () => {
        for (const id of [undefined, null, "", 7, { not: "" }, ["token-1"], "x".repeat(65)]) {
            await expect(revokeAgentToken(id as never)).rejects.toThrow("Invalid input");
        }
        expect(db.agentToken.updateMany).not.toHaveBeenCalled();
    });
});
