import { describe, expect, it } from "vitest";
import {
    AGENT_TOKEN_TTL_MS,
    agentTokenExpiry,
    generateAgentToken,
    hashAgentToken,
    isAgentTokenExpired,
    parseBearerToken,
    tokenDisplayPrefix,
} from "./tokens";

describe("generateAgentToken", () => {
    it("genera tokens distintos con el formato que acepta parseBearerToken", () => {
        const a = generateAgentToken();
        const b = generateAgentToken();
        expect(a).not.toBe(b);
        expect(parseBearerToken(`Bearer ${a}`)).toBe(a);
    });
});

describe("hashAgentToken", () => {
    it("es estable y no contiene el token", () => {
        const token = generateAgentToken();
        expect(hashAgentToken(token)).toBe(hashAgentToken(token));
        expect(hashAgentToken(token)).not.toContain(token.slice(3));
        expect(hashAgentToken(token)).toMatch(/^[0-9a-f]{64}$/);
    });
});

describe("parseBearerToken", () => {
    it("rechaza headers ausentes, de otro esquema o con tokens mal formados", () => {
        const token = generateAgentToken();
        const invalid = [null, "", token, `Basic ${token}`, "Bearer ", "Bearer kw_corto", `Bearer ${token} extra`, `Bearer xx${token.slice(2)}`];
        for (const header of invalid) {
            expect(parseBearerToken(header), String(header)).toBeNull();
        }
    });

    it("acepta el esquema sin importar mayúsculas", () => {
        const token = generateAgentToken();
        expect(parseBearerToken(`bearer ${token}`)).toBe(token);
    });
});

describe("vencimiento de los tokens", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const now = new Date("2026-11-30T12:00:00Z");
    const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);

    it("un token nuevo vence a los 90 días de creado", () => {
        expect(AGENT_TOKEN_TTL_MS).toBe(90 * DAY);
        expect(agentTokenExpiry({ expiresAt: null, createdAt: now }).getTime()).toBe(now.getTime() + 90 * DAY);
    });

    it("respeta el vencimiento guardado", () => {
        const expiresAt = new Date(now.getTime() + DAY);
        expect(agentTokenExpiry({ expiresAt, createdAt: daysAgo(500) })).toEqual(expiresAt);
        expect(isAgentTokenExpired({ expiresAt, createdAt: daysAgo(10), lastUsedAt: now }, now)).toBe(false);
        expect(isAgentTokenExpired({ expiresAt: daysAgo(1), createdAt: daysAgo(10), lastUsedAt: now }, now)).toBe(true);
        expect(isAgentTokenExpired({ expiresAt: now, createdAt: daysAgo(10), lastUsedAt: now }, now)).toBe(true);
    });

    it("un token anterior a los vencimientos vale hasta 90 días después de creado", () => {
        expect(isAgentTokenExpired({ expiresAt: null, createdAt: daysAgo(89), lastUsedAt: now }, now)).toBe(false);
        expect(isAgentTokenExpired({ expiresAt: null, createdAt: daysAgo(91), lastUsedAt: now }, now)).toBe(true);
    });

    it("caduca por inactividad aunque el vencimiento sea posterior", () => {
        const expiresAt = new Date(now.getTime() + 30 * DAY);
        expect(isAgentTokenExpired({ expiresAt, createdAt: daysAgo(200), lastUsedAt: daysAgo(91) }, now)).toBe(true);
        expect(isAgentTokenExpired({ expiresAt, createdAt: daysAgo(200), lastUsedAt: daysAgo(89) }, now)).toBe(false);
        // Sin usar nunca: la inactividad se mide desde que se creó
        expect(isAgentTokenExpired({ expiresAt, createdAt: daysAgo(91), lastUsedAt: null }, now)).toBe(true);
    });
});

describe("tokenDisplayPrefix", () => {
    it("muestra solo el comienzo del token", () => {
        const token = generateAgentToken();
        expect(tokenDisplayPrefix(token)).toHaveLength(9);
        expect(token.startsWith(tokenDisplayPrefix(token))).toBe(true);
    });
});
