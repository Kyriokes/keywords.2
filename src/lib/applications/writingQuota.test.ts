import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ usageLog: { create: vi.fn(), count: vi.fn(), delete: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ default: db }));
const isRateLimitedShared = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rateLimit", () => ({ isRateLimitedShared }));

import { LIMITS } from "@/lib/validation";
import { withWritingQuota } from "./writingQuota";

const owner = { profileId: "profile-1", userId: "user-1" };
const messages = { perHour: "muchos por hora", perMinute: "muchos seguidos", perDay: "muchos por día" };
const written = { ok: true, data: "texto" } as const;
const fails = (code: string) => vi.fn(async () => ({ ok: false as const, code, message: "no" }));

beforeEach(() => {
    vi.clearAllMocks();
    db.usageLog.create.mockResolvedValue({ id: "use-1" });
    db.usageLog.count.mockResolvedValue(LIMITS.coverLettersPerDay);
    db.usageLog.delete.mockResolvedValue({});
    isRateLimitedShared.mockResolvedValue(false);
});

describe("withWritingQuota", () => {
    it("anota el lugar antes de escribir, también el último del día, y lo deja ocupado si salió bien", async () => {
        const write = vi.fn(async () => {
            expect(db.usageLog.create).toHaveBeenCalledWith({ data: { userId: "user-1", action: "GENERATE_COVER_LETTER" }, select: { id: true } });
            return written;
        });

        expect(await withWritingQuota(owner, messages, write)).toEqual(written);
        expect(write).toHaveBeenCalledTimes(1);
        expect(db.usageLog.delete).not.toHaveBeenCalled();
    });

    it("pasado el tope diario no escribe y devuelve el lugar", async () => {
        db.usageLog.count.mockResolvedValue(LIMITS.coverLettersPerDay + 1);
        const write = vi.fn(async () => written);

        expect(await withWritingQuota(owner, messages, write)).toEqual({ ok: false, code: "LIMIT_REACHED", message: "muchos por día" });
        expect(write).not.toHaveBeenCalled();
        expect(db.usageLog.delete).toHaveBeenCalledWith({ where: { id: "use-1" } });
    });

    it.each([
        ["cover-letter:profile-1", 30, 60 * 60 * 1000, "muchos por hora"],
        ["cover-letter-burst:profile-1", 6, 60 * 1000, "muchos seguidos"],
    ])("con el límite %s agotado no escribe ni anota nada", async (key, max, windowMs, message) => {
        isRateLimitedShared.mockImplementation(async (asked: string) => asked === key);
        const write = vi.fn(async () => written);

        expect(await withWritingQuota(owner, messages, write)).toEqual({ ok: false, code: "RATE_LIMITED", message });
        expect(isRateLimitedShared).toHaveBeenCalledWith(key, max, windowMs);
        expect(write).not.toHaveBeenCalled();
        expect(db.usageLog.create).not.toHaveBeenCalled();
    });

    it.each(["AI_SERVICE_UNAVAILABLE", "NO_CV", "STORAGE_FULL"])("con %s devuelve el lugar", async (code) => {
        expect(await withWritingQuota(owner, messages, fails(code))).toMatchObject({ ok: false, code });
        expect(db.usageLog.delete).toHaveBeenCalledWith({ where: { id: "use-1" } });
    });

    it("si la IA respondió algo que no sirve, el pedido cuenta igual", async () => {
        expect(await withWritingQuota(owner, messages, fails("AI_INVALID"))).toMatchObject({ ok: false, code: "AI_INVALID" });
        expect(db.usageLog.delete).not.toHaveBeenCalled();
    });
});
