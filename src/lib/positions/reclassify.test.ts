import { describe, expect, it, vi } from "vitest";
import { finishReclassify } from "./reclassify";

const round = (reclassified: number, nextCursor: string | null) =>
    ({ ok: true, data: { reclassified, nextCursor } }) as const;

describe("finishReclassify", () => {
    it("sin cursor no vuelve a llamar al servidor", async () => {
        const next = vi.fn();

        expect(await finishReclassify({ reclassified: 4, nextCursor: null }, next)).toEqual({ reclassified: 4, complete: true });
        expect(next).not.toHaveBeenCalled();
    });

    it("sigue desde cada cursor hasta la última tanda y suma lo clasificado", async () => {
        const next = vi.fn().mockResolvedValueOnce(round(30, "c2")).mockResolvedValueOnce(round(5, null));

        const result = await finishReclassify({ reclassified: 100, nextCursor: "c1" }, next);

        expect(result).toEqual({ reclassified: 135, complete: true });
        expect(next.mock.calls).toEqual([["c1"], ["c2"]]);
    });

    it("si una tanda falla informa lo que ya quedó clasificado y que no terminó", async () => {
        const next = vi
            .fn()
            .mockResolvedValueOnce(round(30, "c2"))
            .mockResolvedValueOnce({ ok: false, code: "INVALID_INPUT", message: "Cursor inválido." });

        const result = await finishReclassify({ reclassified: 100, nextCursor: "c1" }, next);

        expect(result).toEqual({ reclassified: 130, complete: false, message: "Cursor inválido." });
    });

    it("si una tanda tira (la red, la sesión) tampoco pierde la cuenta", async () => {
        const next = vi.fn().mockRejectedValueOnce(new Error("Failed to fetch"));

        const result = await finishReclassify({ reclassified: 7, nextCursor: "c1" }, next);

        expect(result).toMatchObject({ reclassified: 7, complete: false });
    });

    it("corta si el servidor devuelve un cursor que no avanza", async () => {
        const next = vi.fn().mockResolvedValue(round(1, "c1"));

        const result = await finishReclassify({ reclassified: 0, nextCursor: "c1" }, next);

        expect(result).toMatchObject({ complete: false });
        expect(next).toHaveBeenCalledTimes(1);
    });
});
