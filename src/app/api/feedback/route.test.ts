import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/auth", () => ({ auth }));
const db = vi.hoisted(() => ({ profile: { findUnique: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ default: db }));
const manager = vi.hoisted(() => ({ providerManager: { recordFeedback: vi.fn() } }));
vi.mock("@/lib/ia/providerManager", () => manager);
const rateLimit = vi.hoisted(() => ({ isRateLimitedShared: vi.fn() }));
vi.mock("@/lib/rateLimit", () => rateLimit);

import { POST } from "./route";

const send = (body: unknown) =>
    POST(new Request("http://localhost/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    auth.mockResolvedValue({ user: { id: "user-1" } });
    db.profile.findUnique.mockResolvedValue({ id: "profile-1" });
    manager.providerManager.recordFeedback.mockResolvedValue(true);
    rateLimit.isRateLimitedShared.mockResolvedValue(false);
});

describe("POST /api/feedback", () => {
    it("registra el voto del perfil de la sesión", async () => {
        const response = await send({ providerId: "groq", action: "reject" });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ success: true });
        expect(manager.providerManager.recordFeedback).toHaveBeenCalledWith("profile-1", "groq", "rejected");
    });

    it("frena los votos seguidos del mismo usuario antes de tocar la base", async () => {
        rateLimit.isRateLimitedShared.mockResolvedValue(true);

        const response = await send({ providerId: "groq", action: "reject" });

        expect(response.status).toBe(429);
        expect(rateLimit.isRateLimitedShared).toHaveBeenCalledWith("feedback:user-1", 10, 60_000);
        expect(db.profile.findUnique).not.toHaveBeenCalled();
        expect(manager.providerManager.recordFeedback).not.toHaveBeenCalled();
    });

    it("sin sesión no cuenta para el límite ni registra nada", async () => {
        auth.mockResolvedValue(null);

        const response = await send({ providerId: "groq", action: "reject" });

        expect(response.status).toBe(401);
        expect(rateLimit.isRateLimitedShared).not.toHaveBeenCalled();
        expect(manager.providerManager.recordFeedback).not.toHaveBeenCalled();
    });

    it("rechaza un proveedor o una acción que no existen", async () => {
        expect((await send({ providerId: "inventado", action: "reject" })).status).toBe(400);
        expect((await send({ providerId: "groq", action: "borrar" })).status).toBe(400);
        expect(manager.providerManager.recordFeedback).not.toHaveBeenCalled();
    });
});
