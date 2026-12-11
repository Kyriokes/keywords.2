import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

interface KeywordRow {
    id: string;
    displayName: string | null;
    canonicalText: string;
    category: string | null;
    isApproved: boolean;
    isBlocked: boolean;
    source: string | null;
}
interface AliasRow {
    id: string;
    aliasText: string;
    exactText: string | null;
    keywordId: string;
}
type Where = Record<string, unknown>;

// Base simulada: las tablas de keywords y de alias, con las consultas que usan las acciones
const store = vi.hoisted(() => ({ keywords: [] as KeywordRow[], aliases: [] as AliasRow[] }));
const guards = vi.hoisted(() => ({ isAdminSession: vi.fn() }));
const db = vi.hoisted(() => {
    const matches = (row: Record<string, unknown>, where: Where): boolean =>
        Object.entries(where).every(([field, expected]) => {
            if (field === "NOT") return !matches(row, expected as Where);
            if (expected !== null && typeof expected === "object") {
                return (expected as { in: unknown[] }).in.includes(row[field]);
            }
            return row[field] === expected;
        });
    const withKeyword = (alias: AliasRow) => ({ ...alias, keyword: store.keywords.find((keyword) => keyword.id === alias.keywordId)! });

    const client = {
        keyword: {
            findMany: vi.fn(async (): Promise<unknown[]> => []),
            findUnique: vi.fn(async ({ where }: { where: Where }) => store.keywords.find((row) => matches({ ...row }, where)) ?? null),
            update: vi.fn(async ({ where, data }: { where: Where; data: Partial<KeywordRow> }) => {
                Object.assign(store.keywords.find((row) => matches({ ...row }, where))!, data);
            }),
            updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<KeywordRow> }) => {
                const rows = store.keywords.filter((row) => matches({ ...row }, where));
                rows.forEach((row) => Object.assign(row, data));
                return { count: rows.length };
            }),
            delete: vi.fn(async ({ where }: { where: Where }) => {
                const gone = store.keywords.filter((row) => matches({ ...row }, where)).map((row) => row.id);
                store.keywords = store.keywords.filter((row) => !gone.includes(row.id));
                store.aliases = store.aliases.filter((alias) => !gone.includes(alias.keywordId));
            }),
        },
        keywordAlias: {
            findFirst: vi.fn(async ({ where }: { where: Where }) => {
                const alias = store.aliases.find((row) => matches({ ...row }, where));
                return alias ? withKeyword(alias) : null;
            }),
            findUnique: vi.fn(async ({ where }: { where: Where }) => {
                const alias = store.aliases.find((row) => matches({ ...row }, where));
                return alias ? withKeyword(alias) : null;
            }),
            findMany: vi.fn(async ({ where }: { where: Where }) => store.aliases.filter((row) => matches({ ...row }, where))),
            createMany: vi.fn(async ({ data }: { data: Array<Omit<AliasRow, "id" | "exactText">> }) => {
                for (const row of data) {
                    if (!store.aliases.some((alias) => alias.aliasText === row.aliasText)) {
                        store.aliases.push({ id: `a-${row.aliasText}`, exactText: null, ...row });
                    }
                }
            }),
            updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<AliasRow> }) => {
                const rows = store.aliases.filter((row) => matches({ ...row }, where));
                rows.forEach((row) => Object.assign(row, data));
                return { count: rows.length };
            }),
            deleteMany: vi.fn(async ({ where }: { where: Where }) => {
                const before = store.aliases.length;
                store.aliases = store.aliases.filter((row) => !matches({ ...row }, where));
                return { count: before - store.aliases.length };
            }),
        },
        // La fusión también mueve vínculos con postulaciones y CVs: acá no hay ninguno
        jobApplicationKeyword: { findMany: vi.fn(async () => []), createMany: vi.fn() },
        cVKeyword: { findMany: vi.fn(async () => []), createMany: vi.fn() },
        $transaction: vi.fn(),
    };
    client.$transaction.mockImplementation(async (work: unknown) =>
        typeof work === "function" ? (work as (tx: typeof client) => unknown)(client) : Promise.all(work as Array<Promise<unknown>>)
    );
    return client;
});

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/auth-guards", () => guards);

import {
    approveKeyword,
    blockKeyword,
    deleteKeywordAlias,
    getKeywordAliases,
    mergeKeyword,
    searchDictionaryEntries,
    unapproveKeyword,
    unblockKeyword,
    updateKeyword,
} from "./dictionary-actions";

const keyword = (id: string) => store.keywords.find((row) => row.id === id);
const alias = (aliasText: string) => store.aliases.find((row) => row.aliasText === aliasText);

beforeEach(() => {
    vi.clearAllMocks();
    guards.isAdminSession.mockResolvedValue(true);
    store.keywords = [
        // Aprobada sin escritura exacta: el caso que hay que poder deshacer
        { id: "k-make", displayName: "Make", canonicalText: "make", category: "HERRAMIENTA", isApproved: true, isBlocked: false, source: "admin" },
        { id: "k-react", displayName: "React", canonicalText: "react", category: "FRAMEWORK", isApproved: true, isBlocked: false, source: "seed" },
        // Pendientes, como los deja un usuario
        { id: "k-rest", displayName: "rest", canonicalText: "rest", category: null, isApproved: false, isBlocked: false, source: "user" },
        { id: "k-reactive", displayName: "Reactive", canonicalText: "reactive", category: null, isApproved: false, isBlocked: false, source: "user" },
    ];
    store.aliases = [
        { id: "a-make", aliasText: "make", exactText: null, keywordId: "k-make" },
        { id: "a-makecom", aliasText: "makecom", exactText: null, keywordId: "k-make" },
        { id: "a-react", aliasText: "react", exactText: null, keywordId: "k-react" },
        { id: "a-reactjs", aliasText: "reactjs", exactText: null, keywordId: "k-react" },
        { id: "a-rest", aliasText: "rest", exactText: null, keywordId: "k-rest" },
        { id: "a-reactive", aliasText: "reactive", exactText: null, keywordId: "k-reactive" },
    ];
});

describe("solo para administradores", () => {
    it("ninguna acción de edición corre sin sesión de admin", async () => {
        guards.isAdminSession.mockResolvedValue(false);
        const before = JSON.stringify(store);

        await expect(blockKeyword("k-make")).rejects.toThrow("Forbidden");
        await expect(unapproveKeyword("k-make")).rejects.toThrow("Forbidden");
        await expect(getKeywordAliases("k-make")).rejects.toThrow("Forbidden");
        await expect(deleteKeywordAlias({ keywordId: "k-make", aliasId: "a-makecom" })).rejects.toThrow("Forbidden");
        await expect(updateKeyword({ id: "k-make", displayName: "Make", category: "HERRAMIENTA", exact: true })).rejects.toThrow("Forbidden");

        expect(JSON.stringify(store)).toBe(before);
    });
});

describe("deshacer una aprobación", () => {
    it("una entrada aprobada se puede bloquear y después desbloquear", async () => {
        await expect(blockKeyword("k-make")).resolves.toEqual({ ok: true, data: undefined });
        expect(keyword("k-make")).toMatchObject({ isBlocked: true, isApproved: true });

        await expect(unblockKeyword("k-make")).resolves.toEqual({ ok: true, data: undefined });
        expect(keyword("k-make")).toMatchObject({ isBlocked: false, isApproved: true });
    });

    it("un término pendiente se sigue pudiendo bloquear", async () => {
        await expect(blockKeyword("k-rest")).resolves.toMatchObject({ ok: true });
        expect(keyword("k-rest")?.isBlocked).toBe(true);
    });

    it("bloquear algo que no existe o ya está bloqueado avisa", async () => {
        await blockKeyword("k-make");
        await expect(blockKeyword("k-make")).resolves.toMatchObject({ ok: false, code: "NOT_FOUND" });
        await expect(blockKeyword("no-existe")).resolves.toMatchObject({ ok: false, code: "NOT_FOUND" });
        await expect(blockKeyword(7 as unknown as string)).resolves.toMatchObject({ ok: false, code: "INVALID_INPUT" });
    });

    it("unapproveKeyword devuelve la entrada a la revisión sin tocar sus alias", async () => {
        await expect(unapproveKeyword("k-make")).resolves.toEqual({ ok: true, data: undefined });

        expect(keyword("k-make")).toMatchObject({ isApproved: false, isBlocked: false });
        expect(store.aliases.filter((row) => row.keywordId === "k-make")).toHaveLength(2);
    });

    it("unapproveKeyword deja anotado que fue decisión de un admin, para que la semilla no la vuelva a aprobar", async () => {
        await expect(unapproveKeyword("k-react")).resolves.toEqual({ ok: true, data: undefined });

        expect(keyword("k-react")).toMatchObject({ isApproved: false, isBlocked: false, source: "admin" });
    });

    it("unapproveKeyword avisa si la entrada no está aprobada o el id no sirve", async () => {
        await expect(unapproveKeyword("k-rest")).resolves.toMatchObject({ ok: false, code: "NOT_FOUND" });
        await expect(unapproveKeyword("")).resolves.toMatchObject({ ok: false, code: "INVALID_INPUT" });
        await expect(unapproveKeyword({ id: "k-make" } as unknown as string)).resolves.toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(keyword("k-make")?.isApproved).toBe(true);
    });
});

describe("entradas desaprobadas en el buscador del editor", () => {
    it("la búsqueda incluye las que un admin desaprobó y las marca para poder volver a aprobarlas", async () => {
        db.keyword.findMany.mockResolvedValueOnce([
            {
                id: "k-make", displayName: "Make", canonicalText: "make", category: "HERRAMIENTA",
                isApproved: false, isBlocked: false, source: "admin",
                aliases: [{ aliasText: "make", exactText: null }], _count: { jobApplications: 0 },
            },
            {
                id: "k-react", displayName: "React", canonicalText: "react", category: "FRAMEWORK",
                isApproved: true, isBlocked: false, source: "seed",
                aliases: [{ aliasText: "react", exactText: null }], _count: { jobApplications: 3 },
            },
        ]);

        const entries = await searchDictionaryEntries("ma");

        const [args] = db.keyword.findMany.mock.calls[0] as unknown as [{ where: { AND: Array<{ OR: unknown[] }> } }];
        const { where } = args;
        expect(where.AND[0].OR).toContainEqual({ isApproved: false, isBlocked: false, source: "admin" });
        expect(entries.map((entry) => [entry.id, entry.unapproved, entry.blocked])).toEqual([
            ["k-make", true, false],
            ["k-react", false, false],
        ]);
    });

    it("una entrada desaprobada se puede volver a aprobar", async () => {
        await unapproveKeyword("k-make");
        await expect(approveKeyword({ id: "k-make", displayName: "Make", category: "HERRAMIENTA" })).resolves.toEqual({ ok: true, data: undefined });
        expect(keyword("k-make")).toMatchObject({ isApproved: true, source: "admin" });
    });
});

describe("escritura exacta", () => {
    it("aprobar con escritura exacta deja el alias del nombre con esa escritura", async () => {
        const result = await approveKeyword({ id: "k-rest", displayName: "REST", category: "METODOLOGIA", exact: true });

        expect(result).toEqual({ ok: true, data: undefined });
        expect(keyword("k-rest")).toMatchObject({ isApproved: true, displayName: "REST" });
        expect(alias("rest")).toMatchObject({ keywordId: "k-rest", exactText: "REST" });
    });

    it("aprobar sin pedirla funciona como siempre", async () => {
        await approveKeyword({ id: "k-rest", displayName: "REST", category: "METODOLOGIA" });

        expect(keyword("k-rest")?.isApproved).toBe(true);
        expect(alias("rest")?.exactText).toBeNull();
    });

    it("no acepta escritura exacta para un nombre de varias palabras", async () => {
        const result = await approveKeyword({ id: "k-rest", displayName: "REST API", category: "METODOLOGIA", exact: true });

        expect(result).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(keyword("k-rest")?.isApproved).toBe(false);
        expect(alias("restapi")).toBeUndefined();
    });

    it("desde el editor se puede poner y sacar en una entrada ya aprobada", async () => {
        await expect(updateKeyword({ id: "k-make", displayName: "Make", category: "HERRAMIENTA", exact: true })).resolves.toMatchObject({ ok: true });
        expect(alias("make")?.exactText).toBe("Make");
        // Los otros alias de la entrada no cambian
        expect(alias("makecom")?.exactText).toBeNull();

        // Guardar otro cambio sin hablar de la escritura no la toca
        await updateKeyword({ id: "k-make", displayName: "Make", category: "CLOUD_DEVOPS" });
        expect(alias("make")?.exactText).toBe("Make");

        await updateKeyword({ id: "k-make", displayName: "Make", category: "CLOUD_DEVOPS", exact: false });
        expect(alias("make")?.exactText).toBeNull();
    });

    it("fusionar con escritura exacta mueve el alias con esa escritura", async () => {
        const result = await mergeKeyword({ sourceId: "k-reactive", targetId: "k-react", exactText: "Reactive" });

        expect(result).toEqual({ ok: true, data: undefined });
        expect(keyword("k-reactive")).toBeUndefined();
        expect(alias("reactive")).toMatchObject({ keywordId: "k-react", exactText: "Reactive" });
        // Los alias que ya tenía el destino quedan como estaban
        expect(alias("react")?.exactText).toBeNull();
    });

    it("fusionar sin pedirla funciona como siempre", async () => {
        await expect(mergeKeyword({ sourceId: "k-reactive", targetId: "k-react" })).resolves.toMatchObject({ ok: true });
        expect(alias("reactive")).toMatchObject({ keywordId: "k-react", exactText: null });
    });

    it("al fusionar, la escritura exacta tiene que ser el mismo término en una sola palabra", async () => {
        for (const exactText of ["React", "Reactive Programming", " "]) {
            const result = await mergeKeyword({ sourceId: "k-reactive", targetId: "k-react", exactText });
            expect(result, exactText).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(keyword("k-reactive")).toBeDefined();
        expect(alias("reactive")).toMatchObject({ keywordId: "k-reactive", exactText: null });
    });
});

describe("alias de una entrada", () => {
    it("getKeywordAliases lista los alias y marca cuál es el nombre", async () => {
        await updateKeyword({ id: "k-make", displayName: "Make", category: "HERRAMIENTA", exact: true });

        await expect(getKeywordAliases("k-make")).resolves.toEqual([
            { id: "a-make", text: "Make", exact: true, isName: true },
            { id: "a-makecom", text: "makecom", exact: false, isName: false },
        ]);
        await expect(getKeywordAliases(null as unknown as string)).resolves.toEqual([]);
    });

    it("deleteKeywordAlias borra un alias que no es el nombre", async () => {
        await expect(deleteKeywordAlias({ keywordId: "k-react", aliasId: "a-reactjs" })).resolves.toEqual({ ok: true, data: undefined });

        expect(alias("reactjs")).toBeUndefined();
        expect(alias("react")).toBeDefined();
    });

    it("no borra el alias que es el nombre de la entrada", async () => {
        await expect(deleteKeywordAlias({ keywordId: "k-react", aliasId: "a-react" })).resolves.toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(alias("react")).toBeDefined();
    });

    it("no borra un alias de otra entrada ni acepta argumentos rotos", async () => {
        await expect(deleteKeywordAlias({ keywordId: "k-react", aliasId: "a-makecom" })).resolves.toMatchObject({ ok: false, code: "NOT_FOUND" });
        await expect(deleteKeywordAlias({ keywordId: "k-react" } as never)).resolves.toMatchObject({ ok: false, code: "INVALID_INPUT" });
        await expect(deleteKeywordAlias(null as never)).resolves.toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(store.aliases).toHaveLength(6);
    });
});
