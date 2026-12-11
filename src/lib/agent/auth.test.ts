import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({ agentToken: { findUnique: vi.fn(), update: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { authenticateAgent } from "./auth";
import { generateAgentToken } from "./tokens";

const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);

const request = () => new Request("https://kw.test/api/mcp", { method: "POST", headers: { authorization: `Bearer ${generateAgentToken()}` } });

const record = (overrides: Record<string, unknown> = {}) => ({
    id: "token-1",
    revokedAt: null,
    lastUsedAt: new Date(),
    expiresAt: daysFromNow(30),
    createdAt: daysFromNow(-60),
    user: { id: "user-1", profile: { id: "profile-1" } },
    ...overrides,
});

beforeEach(() => {
    vi.clearAllMocks();
    db.agentToken.update.mockResolvedValue({});
});

describe("authenticateAgent", () => {
    it("acepta un token vigente", async () => {
        db.agentToken.findUnique.mockResolvedValue(record());
        expect(await authenticateAgent(request())).toEqual({ userId: "user-1", profileId: "profile-1", tokenId: "token-1" });
    });

    it("rechaza un token vencido o revocado", async () => {
        db.agentToken.findUnique.mockResolvedValue(record({ expiresAt: daysFromNow(-1) }));
        expect(await authenticateAgent(request())).toBeNull();

        db.agentToken.findUnique.mockResolvedValue(record({ revokedAt: new Date() }));
        expect(await authenticateAgent(request())).toBeNull();
        expect(db.agentToken.update).not.toHaveBeenCalled();
    });

    it("un token anterior a los vencimientos vale hasta 90 días después de creado", async () => {
        db.agentToken.findUnique.mockResolvedValue(record({ expiresAt: null, createdAt: daysFromNow(-80) }));
        expect(await authenticateAgent(request())).not.toBeNull();

        db.agentToken.findUnique.mockResolvedValue(record({ expiresAt: null, createdAt: daysFromNow(-100) }));
        expect(await authenticateAgent(request())).toBeNull();
    });

    it("un token que hace mucho no se usa vale hasta su vencimiento, y anota el uso", async () => {
        db.agentToken.findUnique.mockResolvedValue(record({ lastUsedAt: daysFromNow(-91), createdAt: daysFromNow(-200) }));
        expect(await authenticateAgent(request())).not.toBeNull();
        expect(db.agentToken.update).toHaveBeenCalledTimes(1);

        db.agentToken.findUnique.mockResolvedValue(record({ lastUsedAt: null, expiresAt: daysFromNow(-1) }));
        expect(await authenticateAgent(request())).toBeNull();
    });
});
