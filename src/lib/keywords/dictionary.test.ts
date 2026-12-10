import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
    keywordAlias: { findMany: vi.fn(), createMany: vi.fn() },
    keyword: { count: vi.fn(), findMany: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn() },
    canonicalPosition: { findMany: vi.fn() },
}));
// El candado por perfil corre la función con una transacción: acá, con la misma base simulada
const withProfileLock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/profileLock", () => ({ withProfileLock }));

import {
    ORPHAN_KEYWORD_GRACE_MS,
    USER_KEYWORDS_PER_DAY,
    deleteOrphanKeywords,
    getDictionary,
    invalidateDictionary,
    keywordName,
    lookupTerms,
    resolveTerms,
    standardizeOfferKeywords,
} from "./dictionary";
import { getRoleCatalog, invalidateRoles } from "@/lib/positions/dictionary";

beforeEach(() => {
    vi.clearAllMocks();
    invalidateDictionary();
    invalidateRoles();
    db.keywordAlias.findMany.mockResolvedValue([
        { aliasText: "react", exactText: null, keyword: { id: "k1", displayName: "React", canonicalText: "react", category: "FRAMEWORK" } },
    ]);
    db.canonicalPosition.findMany.mockResolvedValue([{ id: "r1", name: "Frontend Developer", aliases: [{ aliasText: "frontend" }] }]);
});

describe("diccionarios en memoria", () => {
    it("varios pedidos juntos con el diccionario vencido lo leen una sola vez", async () => {
        const dictionaries = await Promise.all([getDictionary(), getDictionary(), getDictionary()]);

        expect(db.keywordAlias.findMany).toHaveBeenCalledTimes(1);
        expect(new Set(dictionaries).size).toBe(1);
        expect(dictionaries[0].keywords.get("k1")?.name).toBe("React");
    });

    it("lo mismo con el catálogo de roles", async () => {
        await Promise.all([getRoleCatalog(), getRoleCatalog()]);

        expect(db.canonicalPosition.findMany).toHaveBeenCalledTimes(1);
    });

    it("si la lectura falla, el próximo pedido vuelve a intentar", async () => {
        db.keywordAlias.findMany.mockRejectedValueOnce(new Error("db down"));

        await expect(getDictionary()).rejects.toThrow("db down");
        await expect(getDictionary()).resolves.toMatchObject({ keywords: expect.any(Map) });
        expect(db.keywordAlias.findMany).toHaveBeenCalledTimes(2);
    });
});

describe("nombre visible de una keyword sin verificar", () => {
    // La escribió el primer usuario que mandó el término; el diccionario verificado no la conoce
    const adulterated = { id: "k-bun", displayName: "B U N 🖕🖕🖕", canonicalText: "b u n 🖕🖕🖕", isApproved: false, isBlocked: false };
    const approved = { id: "k-cs", displayName: "C# (.NET)", canonicalText: "c#", isApproved: true, isBlocked: false };

    beforeEach(() => {
        db.keywordAlias.findMany.mockImplementation(async ({ where }: { where: { aliasText?: { in: string[] } } }) => {
            // Sin filtro por alias es la carga del diccionario verificado
            if (!where.aliasText) {
                return [{ aliasText: "c#", exactText: null, keyword: { ...approved, category: "LENGUAJE" } }];
            }
            return [
                { aliasText: "bun", keyword: adulterated },
                { aliasText: "c#", keyword: approved },
            ].filter((alias) => where.aliasText!.in.includes(alias.aliasText));
        });
    });

    it("keywordName la devuelve sin símbolos si se sabe que no está aprobada", () => {
        expect(keywordName(adulterated)).toBe("B U N");
        expect(keywordName({ displayName: null, canonicalText: "svelte 💩", isApproved: false })).toBe("svelte");
        // Una aprobada la nombró un admin: se respeta tal cual, igual que cuando no se sabe el estado
        expect(keywordName(approved)).toBe("C# (.NET)");
        expect(keywordName({ displayName: "B U N 🖕🖕🖕", canonicalText: "bun" })).toBe("B U N 🖕🖕🖕");
    });

    it("lookupTerms no entrega el nombre con símbolos de una sin verificar", async () => {
        const known = await lookupTerms(["Bun", "C#"]);

        expect(known.get("bun")).toMatchObject({ id: "k-bun", name: "B U N", verified: false });
        expect(known.get("c#")).toMatchObject({ id: "k-cs", name: "C# (.NET)", verified: true });
    });

    it("al revisar una oferta, una sin verificar se muestra como la escribió este usuario", async () => {
        const keywords = await standardizeOfferKeywords(
            [{ nombre: "Bun", cantidad: 2 }, { nombre: "bun", cantidad: 1 }, { nombre: "c#", cantidad: 1 }],
            "",
            10
        );

        expect(keywords).toEqual([
            { nombre: "Bun", cantidad: 3, verificada: false },
            { nombre: "C# (.NET)", cantidad: 1, verificada: true },
        ]);
    });
});

describe("resolveTerms", () => {
    // Base simulada mínima: keywords por canonicalText y alias por clave
    let keywords: Array<{ id: string; canonicalText: string; displayName?: string; createdByProfileId?: string }>;
    let aliases: Map<string, string>;

    beforeEach(() => {
        keywords = [];
        aliases = new Map();
        withProfileLock.mockImplementation(async (_profileId: string, fn: (tx: typeof db) => unknown) => fn(db));
        db.keywordAlias.findMany.mockImplementation(async ({ where }: { where: { aliasText: { in: string[] } } }) =>
            where.aliasText.in
                .filter((key) => aliases.has(key))
                .map((key) => {
                    const keyword = keywords.find((item) => item.id === aliases.get(key))!;
                    return {
                        aliasText: key,
                        keyword: { id: keyword.id, displayName: null, canonicalText: keyword.canonicalText, isApproved: false, isBlocked: false },
                    };
                })
        );
        db.keyword.count.mockResolvedValue(0);
        db.keyword.findMany.mockImplementation(async ({ where }: { where: { canonicalText: { in: string[] } } }) =>
            keywords.filter((keyword) => where.canonicalText.in.includes(keyword.canonicalText))
        );
        db.keyword.createMany.mockImplementation(
            async ({ data }: { data: Array<{ canonicalText: string; displayName?: string; createdByProfileId?: string }> }) => {
                for (const row of data) {
                    if (!keywords.some((keyword) => keyword.canonicalText === row.canonicalText)) {
                        keywords.push({ id: `id-${row.canonicalText}`, ...row });
                    }
                }
            }
        );
        db.keywordAlias.createMany.mockImplementation(async ({ data }: { data: Array<{ aliasText: string; keywordId: string }> }) => {
            for (const row of data) if (!aliases.has(row.aliasText)) aliases.set(row.aliasText, row.keywordId);
        });
    });

    it("sin creador funciona como siempre: crea los desconocidos, sin tope ni candado", async () => {
        const ids = await resolveTerms(["Zig", "Bun"]);

        expect(ids).toEqual(["id-zig", "id-bun"]);
        expect(withProfileLock).not.toHaveBeenCalled();
        expect(db.keyword.count).not.toHaveBeenCalled();
        expect(keywords.every((keyword) => keyword.createdByProfileId === undefined)).toBe(true);
    });

    it("guarda el término nuevo sin emoji ni símbolos, con la misma clave de alias", async () => {
        const ids = await resolveTerms(["Svelte 💩💩", "B U N 🖕🖕🖕", "Node.js"], { createdByProfileId: "profile-1" });

        expect(ids).toHaveLength(3);
        expect(keywords.map((keyword) => keyword.displayName)).toEqual(["Svelte", "B U N", "Node.js"]);
        expect(keywords.map((keyword) => keyword.canonicalText)).toEqual(["svelte", "b u n", "node.js"]);
        expect(Array.from(aliases.keys())).toEqual(["svelte", "bun", "nodejs"]);
    });

    it("con creador anota el perfil en cada keyword nueva y cuenta dentro del candado del perfil", async () => {
        const ids = await resolveTerms(["Zig", "Bun"], { createdByProfileId: "profile-1" });

        expect(ids).toEqual(["id-zig", "id-bun"]);
        expect(withProfileLock).toHaveBeenCalledWith("profile-1", expect.any(Function));
        expect(keywords.map((keyword) => keyword.createdByProfileId)).toEqual(["profile-1", "profile-1"]);

        const where = db.keyword.count.mock.calls[0][0].where;
        expect(where.createdByProfileId).toBe("profile-1");
        expect(Date.now() - where.createdAt.gte.getTime()).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000);
    });

    it("al pasar el tope diario descarta los desconocidos que sobran, sin fallar", async () => {
        db.keyword.count.mockResolvedValue(USER_KEYWORDS_PER_DAY - 1);

        const ids = await resolveTerms(["Zig", "Bun", "Deno"], { createdByProfileId: "profile-1" });

        expect(ids).toEqual(["id-zig"]);
        expect(keywords).toHaveLength(1);
        expect(Array.from(aliases.keys())).toEqual(["zig"]);
    });

    it("con el tope agotado no crea nada, pero los términos conocidos se resuelven igual", async () => {
        keywords.push({ id: "k-react", canonicalText: "react" });
        aliases.set("react", "k-react");
        db.keyword.count.mockResolvedValue(USER_KEYWORDS_PER_DAY);

        const ids = await resolveTerms(["React", "Zig"], { createdByProfileId: "profile-1" });

        expect(ids).toEqual(["k-react"]);
        expect(db.keyword.createMany).not.toHaveBeenCalled();
        expect(db.keywordAlias.createMany).not.toHaveBeenCalled();
    });

    it("una keyword vieja con el mismo texto se reutiliza sin gastar el cupo", async () => {
        keywords.push({ id: "k-zig", canonicalText: "zig" });
        db.keyword.count.mockResolvedValue(USER_KEYWORDS_PER_DAY);

        const ids = await resolveTerms(["Zig"], { createdByProfileId: "profile-1" });

        expect(ids).toEqual(["k-zig"]);
        expect(db.keyword.createMany).not.toHaveBeenCalled();
        expect(aliases.get("zig")).toBe("k-zig");
    });
});

describe("deleteOrphanKeywords", () => {
    it("borra en una consulta solo las sin verificar del perfil que no usa ninguna postulación ni CV", async () => {
        db.keyword.deleteMany.mockResolvedValue({ count: 3 });

        await expect(deleteOrphanKeywords("profile-1")).resolves.toBe(3);

        expect(db.keyword.deleteMany).toHaveBeenCalledTimes(1);
        const where = db.keyword.deleteMany.mock.calls[0][0].where;
        expect(where).toMatchObject({
            createdByProfileId: "profile-1",
            source: "user",
            isApproved: false,
            isBlocked: false,
            jobApplications: { none: {} },
            cvs: { none: {} },
        });
        // Las recién creadas no se tocan: puede haber una postulación a punto de guardarse con ellas
        expect(Date.now() - where.createdAt.lt.getTime()).toBeGreaterThanOrEqual(ORPHAN_KEYWORD_GRACE_MS);
    });

    it("si la limpieza falla no rompe el borrado de la postulación", async () => {
        db.keyword.deleteMany.mockRejectedValue(new Error("db down"));
        const log = vi.spyOn(console, "error").mockImplementation(() => {});

        await expect(deleteOrphanKeywords("profile-1")).resolves.toBe(0);
        log.mockRestore();
    });
});
