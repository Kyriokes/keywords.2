import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const guards = vi.hoisted(() => ({ adminSessionUserId: vi.fn() }));
vi.mock("@/lib/auth-guards", () => guards);
const factory = vi.hoisted(() => ({ createProvider: vi.fn() }));
vi.mock("@/lib/ia/providers/factory", () => factory);
const manager = vi.hoisted(() => ({ providerManager: { reportPing: vi.fn() } }));
vi.mock("@/lib/ia/providerManager", () => manager);
const rateLimit = vi.hoisted(() => ({ isRateLimitedShared: vi.fn() }));
vi.mock("@/lib/rateLimit", () => rateLimit);

import * as route from "./route";

const checkHealth = vi.fn();
const ping = (provider = "groq") => route.POST(new NextRequest(`http://localhost/api/admin/ping?provider=${provider}`, { method: "POST" }));

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    guards.adminSessionUserId.mockResolvedValue("admin-1");
    rateLimit.isRateLimitedShared.mockResolvedValue(false);
    checkHealth.mockResolvedValue({ ok: true });
    factory.createProvider.mockImplementation((id: string) => (id === "groq" ? { id: "groq", name: "Groq", checkHealth } : null));
});

describe("/api/admin/ping", () => {
    it("solo responde por POST: una navegación desde otro sitio no dispara un ping", () => {
        expect(Object.keys(route).filter((name) => name === name.toUpperCase())).toEqual(["POST"]);
    });

    it("un administrador hace el ping y el resultado queda anotado en el estado del proveedor", async () => {
        const response = await ping();

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ status: "ok", latency: expect.any(Number) });
        expect(manager.providerManager.reportPing).toHaveBeenCalledWith("groq", { ok: true });
    });

    it("sin sesión de administrador no llama al proveedor", async () => {
        guards.adminSessionUserId.mockResolvedValue(null);

        const response = await ping();

        expect(response.status).toBe(403);
        expect(checkHealth).not.toHaveBeenCalled();
        expect(rateLimit.isRateLimitedShared).not.toHaveBeenCalled();
    });

    it("frena los pings seguidos del mismo administrador antes de llamar al proveedor", async () => {
        rateLimit.isRateLimitedShared.mockResolvedValue(true);

        const response = await ping();

        expect(response.status).toBe(429);
        expect(await response.json()).toMatchObject({ status: "error", error: expect.stringContaining("Esperá") });
        expect(rateLimit.isRateLimitedShared).toHaveBeenCalledWith("admin-ping:admin-1", 20, 60_000);
        expect(checkHealth).not.toHaveBeenCalled();
        expect(manager.providerManager.reportPing).not.toHaveBeenCalled();
    });

    it("un proveedor desconocido o sin key responde 404 sin gastar un ping", async () => {
        const response = await ping("inventado");

        expect(response.status).toBe(404);
        expect(rateLimit.isRateLimitedShared).not.toHaveBeenCalled();
    });

    it("si el ping falla devuelve el motivo que informó el proveedor, ya clasificado", async () => {
        checkHealth.mockResolvedValue({ ok: false, error: "Credenciales rechazadas: revisá la API key (401)" });

        const response = await ping();

        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ status: "error", error: "Credenciales rechazadas: revisá la API key (401)" });
        expect(manager.providerManager.reportPing).toHaveBeenCalledWith("groq", { ok: false, error: "Credenciales rechazadas: revisá la API key (401)" });
    });

    it("si el ping revienta no devuelve el detalle del error", async () => {
        checkHealth.mockRejectedValue(new Error("Incorrect API key provided: sk-secreto"));

        const response = await ping();

        expect(response.status).toBe(500);
        expect(JSON.stringify(await response.json())).not.toContain("sk-secreto");
    });
});
