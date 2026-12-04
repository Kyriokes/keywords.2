import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ authenticateAgent: vi.fn() }));
vi.mock("@/lib/agent/auth", () => auth);
const limiter = vi.hoisted(() => ({ isRateLimitedShared: vi.fn() }));
vi.mock("@/lib/rateLimit", () => limiter);
const mcp = vi.hoisted(() => ({ MAX_BATCH: 20, handleMcpPayload: vi.fn() }));
vi.mock("@/lib/agent/mcp", () => mcp);
vi.mock("@/lib/agent/tools", () => ({ SERVER_INSTRUCTIONS: "", SERVER_VERSION: "test", agentTools: [] }));

import { POST } from "./route";

const ping = { jsonrpc: "2.0", id: 1, method: "ping" };

function post(body: unknown) {
    const request = new Request("https://kw.test/api/mcp", { method: "POST", body: JSON.stringify(body) });
    const text = vi.spyOn(request, "text");
    return { request, text };
}

beforeEach(() => {
    vi.clearAllMocks();
    auth.authenticateAgent.mockResolvedValue({ userId: "user-1", profileId: "profile-1", tokenId: "token-1" });
    limiter.isRateLimitedShared.mockResolvedValue(false);
    mcp.handleMcpPayload.mockResolvedValue({ jsonrpc: "2.0", id: 1, result: {} });
});

describe("POST /api/mcp", () => {
    it("cuenta el límite por usuario, no por token: varios tokens comparten el cupo", async () => {
        await POST(post(ping).request);
        auth.authenticateAgent.mockResolvedValue({ userId: "user-1", profileId: "profile-1", tokenId: "token-2" });
        await POST(post(ping).request);

        expect(limiter.isRateLimitedShared.mock.calls.map((call) => call[0])).toEqual(["mcp:user-1", "mcp:user-1"]);
    });

    it("frena con 429 antes de leer el cuerpo", async () => {
        limiter.isRateLimitedShared.mockResolvedValue(true);
        const { request, text } = post(ping);

        const response = await POST(request);

        expect(response.status).toBe(429);
        expect(text).not.toHaveBeenCalled();
        expect(mcp.handleMcpPayload).not.toHaveBeenCalled();
    });

    it("cada mensaje de un lote ocupa un lugar del cupo", async () => {
        await POST(post([ping, ping, ping]).request);

        expect(limiter.isRateLimitedShared).toHaveBeenCalledTimes(3);
        expect(mcp.handleMcpPayload).toHaveBeenCalledTimes(1);
    });

    it("un lote que se pasa del cupo no se ejecuta", async () => {
        limiter.isRateLimitedShared.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);

        const response = await POST(post([ping, ping, ping, ping, ping]).request);

        expect(response.status).toBe(429);
        // Corta en el primer mensaje que no entra: no sigue sumando
        expect(limiter.isRateLimitedShared).toHaveBeenCalledTimes(3);
        expect(mcp.handleMcpPayload).not.toHaveBeenCalled();
    });

    it("sin token válido responde 401 y no toca el límite", async () => {
        auth.authenticateAgent.mockResolvedValue(null);

        const response = await POST(post(ping).request);

        expect(response.status).toBe(401);
        expect(limiter.isRateLimitedShared).not.toHaveBeenCalled();
    });
});
