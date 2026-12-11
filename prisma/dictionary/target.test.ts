import { describe, expect, it } from "vitest";
import { describeTarget, isLocalTarget, resolveRun } from "./target";

const LOCAL = "postgresql://postgres:clave-local@localhost:5432/keywords";
const REMOTE = "postgresql://dueno:clave-secreta@ep-algo.sa-east-1.aws.neon.tech/keywords?sslmode=require&password=otra-clave";

describe("describeTarget", () => {
    it("muestra el host y la base, nunca el usuario, la clave ni los parámetros", () => {
        expect(describeTarget(LOCAL)).toBe("localhost/keywords");

        const remote = describeTarget(REMOTE);
        expect(remote).toBe("ep-algo.sa-east-1.aws.neon.tech/keywords");
        expect(remote).not.toMatch(/dueno|clave|sslmode/);
    });

    it("no rompe con una URL vacía o inválida", () => {
        expect(describeTarget(undefined)).toMatch(/no definida o inválida/);
        expect(describeTarget("no es una url")).toMatch(/no definida o inválida/);
    });
});

describe("isLocalTarget", () => {
    it("solo esta misma máquina cuenta como local", () => {
        for (const host of ["localhost", "127.0.0.1", "127.0.0.53", "[::1]", "LOCALHOST"]) {
            expect(isLocalTarget(`postgresql://u:p@${host}:5432/db`), host).toBe(true);
        }
    });

    it("todo lo demás no es claramente local", () => {
        const urls = [
            REMOTE,
            "postgresql://u:p@localhost.ejemplo.com/db",
            "postgresql://u:p@127.0.0.1.ejemplo.com/db",
            "postgresql://u:p@192.168.0.10/db",
            "postgresql://u:p@db/db",
            "postgresql://u:p@/db?host=/var/run/postgresql",
            "no es una url",
            "",
            undefined,
        ];
        for (const url of urls) {
            expect(isLocalTarget(url), String(url)).toBe(false);
        }
    });
});

describe("DATABASE_URL por socket unix", () => {
    const SOCKET = "postgresql://postgres:clave@/kw?host=/var/run/postgresql";

    it("se describe con la ruta del socket y la base, sin credenciales", () => {
        expect(describeTarget(SOCKET)).toBe("socket:/var/run/postgresql/kw");
        expect(describeTarget("postgres://u@/kw?sslmode=disable&host=%2Ftmp")).toBe("socket:/tmp/kw");
        expect(describeTarget(SOCKET)).not.toContain("clave");
        // Con un host escrito, Prisma usa igual el socket del parámetro
        expect(describeTarget("postgresql://u@localhost/kw?host=/var/run/postgresql")).toBe("socket:/var/run/postgresql/kw");
        expect(isLocalTarget("postgresql://u@localhost/kw?host=/cloudsql/proyecto")).toBe(false);
    });

    it("no cuenta como local (un socket puede ser un proxy a otra base), pero se puede aplicar nombrándolo", () => {
        expect(isLocalTarget(SOCKET)).toBe(false);
        expect(resolveRun(["--apply"], SOCKET)).toMatchObject({ apply: false, error: expect.stringContaining("--target=socket:/var/run/postgresql/kw") });
        expect(resolveRun(["--apply", "--target=socket:/var/run/postgresql/kw"], SOCKET)).toEqual({ apply: true, error: null });
        expect(resolveRun(["--apply", "--target=socket:/tmp/kw"], SOCKET)).toMatchObject({ apply: false });
    });

    it("una URL que no se puede interpretar sugiere cómo escribirla", () => {
        expect(resolveRun(["--apply"], "postgresql://u@/kw")).toMatchObject({
            apply: false,
            error: expect.stringContaining("localhost"),
        });
    });
});

describe("resolveRun", () => {
    it("sin --apply simula, sea cual sea la base", () => {
        expect(resolveRun([], LOCAL)).toEqual({ apply: false, error: null });
        expect(resolveRun([], REMOTE)).toEqual({ apply: false, error: null });
        expect(resolveRun(["--dry-run"], REMOTE)).toEqual({ apply: false, error: null });
    });

    it("--dry-run gana si viene junto con --apply", () => {
        expect(resolveRun(["--apply", "--dry-run"], LOCAL)).toEqual({ apply: false, error: null });
    });

    it("en una base local alcanza con --apply", () => {
        expect(resolveRun(["--apply"], LOCAL)).toEqual({ apply: true, error: null });
    });

    it("en una base que no es local se niega a escribir si no se la nombra", () => {
        const run = resolveRun(["--apply"], REMOTE);

        expect(run.apply).toBe(false);
        expect(run.error).toContain("ep-algo.sa-east-1.aws.neon.tech/keywords");
        expect(run.error).toContain("--target=");
        expect(run.error).not.toMatch(/dueno|clave/);
    });

    it("nombrar otra base no alcanza", () => {
        for (const target of ["--target=localhost/keywords", "--target=ep-algo.sa-east-1.aws.neon.tech", "--target=", "--target"]) {
            expect(resolveRun(["--apply", target], REMOTE)).toMatchObject({ apply: false, error: expect.any(String) });
        }
    });

    it("escribe en una base que no es local solo si --target la nombra exactamente", () => {
        expect(resolveRun(["--apply", "--target=ep-algo.sa-east-1.aws.neon.tech/keywords"], REMOTE)).toEqual({
            apply: true,
            error: null,
        });
    });

    it("sin una DATABASE_URL válida no escribe", () => {
        expect(resolveRun(["--apply"], undefined)).toMatchObject({ apply: false, error: expect.any(String) });
        expect(resolveRun(["--apply", "--target=(DATABASE_URL no definida o inválida)"], "no es una url")).toMatchObject({
            apply: false,
            error: expect.any(String),
        });
    });
});
