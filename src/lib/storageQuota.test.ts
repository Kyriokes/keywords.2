import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { Prisma } from "@prisma/client";
import { hasStorageFor, PROFILE_STORAGE_LIMIT_BYTES, profileStorageBytes, textBytes } from "./storageQuota";

const txWith = (bytes: unknown) => ({ $queryRaw: vi.fn().mockResolvedValue([{ bytes }]) }) as unknown as Prisma.TransactionClient;

describe("textBytes", () => {
    it("cuenta bytes UTF-8 e ignora los vacíos", () => {
        expect(textBytes("abc", "ñ", null, undefined, "")).toBe(5);
    });
});

describe("profileStorageBytes", () => {
    it("suma las notas del historial de cada postulación", async () => {
        const tx = txWith(0);
        await profileStorageBytes(tx, "p1");

        const [strings] = vi.mocked(tx.$queryRaw).mock.calls[0] as unknown as [TemplateStringsArray];
        expect(strings.join("?")).toContain('FROM "ApplicationEvent"');
    });

    it("suma los textos de las entrevistas y de los contactos", async () => {
        const tx = txWith(0);
        await profileStorageBytes(tx, "p1");

        const [strings, ...values] = vi.mocked(tx.$queryRaw).mock.calls[0] as unknown as [TemplateStringsArray, ...string[]];
        const sql = strings.join("?");
        for (const text of ['FROM "Interview"', '"meetingUrl"', '"platform"', 'FROM "Contact"', '"email"']) expect(sql).toContain(text);
        // Cada parte filtra por el perfil
        expect(values.every((value) => value === "p1")).toBe(true);
        expect(values).toHaveLength(7);
    });

    it("lee el total que devuelve la base, venga como bigint o como texto", async () => {
        await expect(profileStorageBytes(txWith(BigInt(1234)), "p1")).resolves.toBe(1234);
        await expect(profileStorageBytes(txWith("99"), "p1")).resolves.toBe(99);
        await expect(profileStorageBytes(txWith(null), "p1")).resolves.toBe(0);
    });
});

describe("hasStorageFor", () => {
    it("deja guardar mientras no se pase del máximo", async () => {
        await expect(hasStorageFor(txWith(PROFILE_STORAGE_LIMIT_BYTES - 10), "p1", 10)).resolves.toBe(true);
        await expect(hasStorageFor(txWith(PROFILE_STORAGE_LIMIT_BYTES - 10), "p1", 11)).resolves.toBe(false);
    });

    it("no consulta la base si no se agrega nada", async () => {
        const tx = txWith(PROFILE_STORAGE_LIMIT_BYTES * 2);
        await expect(hasStorageFor(tx, "p1", 0)).resolves.toBe(true);
        expect(tx.$queryRaw).not.toHaveBeenCalled();
    });
});
