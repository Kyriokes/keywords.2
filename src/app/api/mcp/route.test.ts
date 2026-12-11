import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ default: {} }));

const auth = vi.hoisted(() => ({ authenticateAgent: vi.fn() }));
vi.mock("@/lib/agent/auth", () => auth);
const limiter = vi.hoisted(() => ({ isRateLimitedShared: vi.fn() }));
// El límite compartido (el de los pedidos con token) se simula; el de memoria, que frena los intentos sin token, es el real
vi.mock("@/lib/rateLimit", async (original) => ({ ...(await original<object>()), isRateLimitedShared: limiter.isRateLimitedShared }));
const mcp = vi.hoisted(() => ({ MAX_BATCH: 20, handleMcpPayload: vi.fn() }));
vi.mock("@/lib/agent/mcp", () => mcp);
vi.mock("@/lib/agent/tools", () => ({ SERVER_INSTRUCTIONS: "", SERVER_VERSION: "test", agentTools: [] }));

import { FAILED_AUTH_LIMIT } from "@/lib/agent/authThrottle";
import { POST } from "./route";

const ping = { jsonrpc: "2.0", id: 1, method: "ping" };

/** Un header con forma de token: si es válido o no lo decide authenticateAgent (simulado). */
const WELL_FORMED = { authorization: `Bearer kw_${"a".repeat(43)}` };

function post(body: unknown, headers: Record<string, string> = WELL_FORMED) {
    const request = new Request("https://kw.test/api/mcp", { method: "POST", body: JSON.stringify(body), headers });
    return { request };
}

/** Un pedido como llega en la plataforma: la IP del cliente la escribe ella, no quien hace el pedido. */
const from = (ip: string, auth: Record<string, string> = WELL_FORMED) =>
    post(ping, { ...auth, "x-real-ip": ip, "x-forwarded-for": ip }).request;

afterEach(() => {
    vi.unstubAllEnvs();
});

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
        const { request } = post(ping);

        const response = await POST(request);

        expect(response.status).toBe(429);
        expect(request.bodyUsed).toBe(false);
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

describe("POST /api/mcp sin token válido", () => {
    beforeEach(() => {
        vi.stubEnv("VERCEL", "1");
        auth.authenticateAgent.mockResolvedValue(null);
    });

    it("cuenta los intentos por IP y, pasado el cupo, los frena antes de consultar el token", async () => {
        for (let i = 0; i < FAILED_AUTH_LIMIT.max; i++) {
            expect((await POST(from("203.0.113.7"))).status).toBe(401);
        }
        expect(auth.authenticateAgent).toHaveBeenCalledTimes(FAILED_AUTH_LIMIT.max);

        const blocked = await POST(from("203.0.113.7"));

        expect(blocked.status).toBe(429);
        // Ni la consulta del token ni el límite compartido: el pedido frenado no llega a la base
        expect(auth.authenticateAgent).toHaveBeenCalledTimes(FAILED_AUTH_LIMIT.max);
        expect(limiter.isRateLimitedShared).not.toHaveBeenCalled();
        // Otra IP no paga por esos intentos
        expect((await POST(from("203.0.113.8"))).status).toBe(401);
    });

    it("los pedidos con token válido no gastan ese cupo: usar la cuenta no la deja afuera", async () => {
        for (let i = 0; i < FAILED_AUTH_LIMIT.max - 1; i++) await POST(from("198.51.100.1"));

        auth.authenticateAgent.mockResolvedValue({ userId: "user-1", profileId: "profile-1", tokenId: "token-1" });
        for (let i = 0; i < FAILED_AUTH_LIMIT.max * 2; i++) {
            expect((await POST(from("198.51.100.1"))).status).toBe(200);
        }

        // Todavía le queda el último intento fallido del cupo
        auth.authenticateAgent.mockResolvedValue(null);
        expect((await POST(from("198.51.100.1"))).status).toBe(401);
    });

    it("un pedido sin token o con uno que no tiene forma de token recibe 401 sin consultar la base ni gastar el cupo de la IP", async () => {
        for (let i = 0; i < FAILED_AUTH_LIMIT.max * 2; i++) {
            expect((await POST(from("203.0.113.50", {}))).status).toBe(401);
            expect((await POST(from("203.0.113.50", { authorization: "Bearer no-es-un-token" }))).status).toBe(401);
        }
        expect(auth.authenticateAgent).not.toHaveBeenCalled();

        // Un cliente mal configurado en la misma red no deja afuera a quien tiene un token válido
        auth.authenticateAgent.mockResolvedValue({ userId: "user-1", profileId: "profile-1", tokenId: "token-1" });
        expect((await POST(from("203.0.113.50"))).status).toBe(200);
    });

    it("las direcciones IPv6 de una misma red comparten el cupo: cambiar los últimos bloques no lo evade", async () => {
        for (let i = 0; i < FAILED_AUTH_LIMIT.max; i++) {
            expect((await POST(from(`2001:db8:aa:bb::${(i + 1).toString(16)}`))).status).toBe(401);
        }

        expect((await POST(from("2001:db8:aa:bb:1234:5678:9abc:def0"))).status).toBe(429);
        expect((await POST(from("2001:db8:aa:cc::1"))).status).toBe(401);
    });

    it("fuera de la plataforma no arma la clave con la IP que declara el pedido: nadie puede gastarle el cupo a otro", async () => {
        vi.unstubAllEnvs();
        vi.stubEnv("VERCEL", "");

        for (let i = 0; i < FAILED_AUTH_LIMIT.max + 5; i++) {
            expect((await POST(from("192.0.2.55"))).status).toBe(401);
        }
    });
});

describe("POST /api/mcp con un cuerpo grande", () => {
    function streamed(chunks: number, chunkBytes: number) {
        let pulled = 0;
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                if (pulled === chunks) return controller.close();
                pulled++;
                controller.enqueue(new Uint8Array(chunkBytes).fill(32));
            },
        });
        // Sin Content-Length, como llega un cuerpo enviado en partes
        const request = new Request("https://kw.test/api/mcp", { method: "POST", body, duplex: "half", headers: WELL_FORMED } as RequestInit);
        return { request, pulled: () => pulled };
    }

    it("corta al pasar el máximo aunque no venga el tamaño declarado, sin leer el resto", async () => {
        const { request, pulled } = streamed(40, 100_000);

        const response = await POST(request);

        expect(response.status).toBe(413);
        expect(pulled()).toBeLessThan(15);
        expect(mcp.handleMcpPayload).not.toHaveBeenCalled();
    });

    it("un cuerpo en partes que entra en el máximo se procesa completo", async () => {
        const text = JSON.stringify(ping);
        const bytes = new TextEncoder().encode(text);
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(bytes.slice(0, 5));
                controller.enqueue(bytes.slice(5));
                controller.close();
            },
        });
        const request = new Request("https://kw.test/api/mcp", { method: "POST", body, duplex: "half", headers: WELL_FORMED } as RequestInit);

        expect((await POST(request)).status).toBe(200);
        expect(mcp.handleMcpPayload.mock.calls[0][0]).toEqual(ping);
    });
});

describe("POST /api/mcp con un cuerpo de texto", () => {
    it("ignora la marca de orden de bytes del comienzo, como cualquier lector de texto", async () => {
        const request = new Request("https://kw.test/api/mcp", { method: "POST", body: `﻿${JSON.stringify(ping)}`, headers: WELL_FORMED });

        expect((await POST(request)).status).toBe(200);
        expect(mcp.handleMcpPayload.mock.calls[0][0]).toEqual(ping);
    });
});
