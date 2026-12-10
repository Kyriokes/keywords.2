import { describe, expect, it } from "vitest";
import { connectCommands, mcpServerUrl } from "./connect";

const headers = (values: Record<string, string>) => new Headers(values);
const configured = { url: "https://kw.example", configured: true };
const notConfigured = { url: "https://kw.example", configured: false };

describe("mcpServerUrl", () => {
    it("con un dominio configurado usa ese, entre por donde entre el pedido", () => {
        const fromPreview = headers({ "x-forwarded-host": "kw-git-rama-otro.preview.example", host: "interno:3000", "x-forwarded-proto": "http" });

        expect(mcpServerUrl(fromPreview, configured)).toBe("https://kw.example/api/mcp");
        expect(mcpServerUrl(headers({}), configured)).toBe("https://kw.example/api/mcp");
    });

    it("sin dominio configurado (desarrollo local) usa el host del pedido", () => {
        expect(mcpServerUrl(headers({ host: "localhost:3000" }), notConfigured)).toBe("http://localhost:3000/api/mcp");
        expect(mcpServerUrl(headers({ "x-forwarded-host": "kw.local", "x-forwarded-proto": "https", host: "127.0.0.1:3000" }), notConfigured)).toBe(
            "https://kw.local/api/mcp"
        );
        expect(mcpServerUrl(headers({ host: "kw.local" }), notConfigured)).toBe("https://kw.local/api/mcp");
    });

    it("un host o un protocolo raros no llegan al comando que el usuario pega en su terminal", () => {
        for (const host of ["kw.local; curl evil.test", "kw.local/$(id)", "a b", '"kw.local"', "kw.local`id`", ""]) {
            expect(mcpServerUrl(headers({ "x-forwarded-host": host }), notConfigured), host).toBe("https://kw.example/api/mcp");
        }
        expect(mcpServerUrl(headers({ host: "kw.local", "x-forwarded-proto": "javascript" }), notConfigured)).toBe("https://kw.local/api/mcp");
        expect(mcpServerUrl(headers({ host: "kw.local", "x-forwarded-proto": "https,http" }), notConfigured)).toBe("https://kw.local/api/mcp");
    });
});

describe("connectCommands", () => {
    const { unix, powershell } = connectCommands("https://kw.example/api/mcp");

    it("registran el servidor en Claude Code con la URL y el header de autorización", () => {
        for (const command of [unix, powershell]) {
            expect(command).toContain("claude mcp add --transport http --scope user keywords https://kw.example/api/mcp --header");
        }
    });

    it("no llevan el token escrito: lo piden al correr y lo leen de una variable, así no queda en el historial", () => {
        expect(unix).toContain("read -rs KW_TOKEN");
        expect(unix).toContain('--header "Authorization: Bearer $KW_TOKEN"');
        expect(unix).toMatch(/; unset KW_TOKEN$/);

        expect(powershell).toMatch(/^\$kwToken = Read-Host "Token";/);
        expect(powershell).toContain('--header "Authorization: Bearer $kwToken"');
        expect(powershell).toMatch(/; Remove-Variable kwToken$/);

        for (const command of [unix, powershell]) expect(command).not.toMatch(/kw_/);
    });

    it("si el token no se pudo leer o quedó vacío no registran nada, en vez de guardar una conexión sin token", () => {
        expect(unix).toContain('read -rs KW_TOKEN && echo && [ -n "$KW_TOKEN" ] && claude mcp add');
        expect(powershell).toContain("if ($kwToken) { claude mcp add");
    });
});
