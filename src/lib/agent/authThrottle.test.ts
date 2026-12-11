import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ default: {} }));

import { FAILED_AUTH_LIMIT, failedAuthKey, isAuthThrottled, recordFailedAuth } from "./authThrottle";

const onPlatform = { VERCEL: "1" };
const key = (headers: Record<string, string>, env: Record<string, string | undefined> = onPlatform) => failedAuthKey(new Headers(headers), env);

describe("failedAuthKey", () => {
    it("usa la IP que escribe la plataforma", () => {
        expect(key({ "x-real-ip": "203.0.113.7" })).toBe("mcp-auth:203.0.113.7");
        expect(key({ "x-forwarded-for": " 203.0.113.9 , 10.0.0.1" })).toBe("mcp-auth:203.0.113.9");
    });

    it("fuera de la plataforma no hay clave: esas cabeceras las escribe quien hace el pedido", () => {
        expect(key({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "203.0.113.7" }, {})).toBeNull();
        expect(key({ "x-real-ip": "203.0.113.7" }, { VERCEL: "0" })).toBeNull();
    });

    it("de una IPv6 toma la red de 64 bits, escrita siempre igual", () => {
        const network = "mcp-auth:2001:db8:aa:bb::/64";
        expect(key({ "x-real-ip": "2001:db8:aa:bb::1" })).toBe(network);
        expect(key({ "x-real-ip": "2001:0DB8:00aa:00bb:ffff:ffff:ffff:ffff" })).toBe(network);
        expect(key({ "x-real-ip": "2001:db8:aa:bc::1" })).not.toBe(network);
        expect(key({ "x-real-ip": "::1" })).toBe("mcp-auth:0:0:0:0::/64");
        // Una IPv4 escrita como IPv6 es la misma máquina
        expect(key({ "x-real-ip": "::ffff:203.0.113.7" })).toBe("mcp-auth:203.0.113.7");
    });

    it("sin IP o con algo que no es una IP no arma clave", () => {
        for (const ip of ["", "desconocida", "203.0.113", "1:2:3", "1::2::3", "2001:db8:aa:bb:1:2:3:4:5", "g001:db8::1", "x".repeat(200)]) {
            expect(key({ "x-real-ip": ip }), ip).toBeNull();
        }
        expect(key({})).toBeNull();
    });
});

describe("cupo de pedidos fallidos", () => {
    it("frena recién cuando se anotaron tantos fallos como el máximo, y sin clave nunca frena", () => {
        const throttleKey = "mcp-auth:192.0.2.200";
        for (let i = 0; i < FAILED_AUTH_LIMIT.max; i++) {
            expect(isAuthThrottled(throttleKey)).toBe(false);
            recordFailedAuth(throttleKey);
        }
        expect(isAuthThrottled(throttleKey)).toBe(true);

        for (let i = 0; i < FAILED_AUTH_LIMIT.max + 1; i++) recordFailedAuth(null);
        expect(isAuthThrottled(null)).toBe(false);
    });
});
