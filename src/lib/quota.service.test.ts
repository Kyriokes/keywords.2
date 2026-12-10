import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = { id: string; role: string; dailyAnalysesLimit: number; dailyAnalysesUsed: number; dailyAnalysesDate: Date | null };
type Condition = { gt?: number; lt?: number | Date; gte?: Date } | null;
interface Where {
    id?: string;
    OR?: Where[];
    dailyAnalysesUsed?: Condition;
    dailyAnalysesDate?: Condition;
}
type Data = { dailyAnalysesUsed?: number | { increment?: number; decrement?: number }; dailyAnalysesDate?: Date };

// Una fila de usuario en memoria que entiende los filtros que usa el servicio: así se prueba qué
// actualiza cada UPDATE condicional y no solo con qué argumentos se llamó a Prisma
const table = vi.hoisted(() => ({ row: null as unknown }));

function matches(value: number | Date | null, condition: Condition | undefined): boolean {
    if (condition === undefined) return true;
    if (condition === null) return value === null;
    if (value === null) return false;
    const n = +value;
    if (condition.gt !== undefined && !(n > +condition.gt)) return false;
    if (condition.lt !== undefined && !(n < +condition.lt)) return false;
    if (condition.gte !== undefined && !(n >= +condition.gte)) return false;
    return true;
}

function rowMatches(row: Row, where: Where): boolean {
    if (where.id !== undefined && where.id !== row.id) return false;
    if (where.OR && !where.OR.some((option) => rowMatches(row, option))) return false;
    return matches(row.dailyAnalysesUsed, where.dailyAnalysesUsed) && matches(row.dailyAnalysesDate, where.dailyAnalysesDate);
}

vi.mock("@/lib/prisma", () => ({
    default: {
        user: {
            findUnique: vi.fn(async () => table.row),
            updateMany: vi.fn(async ({ where, data }: { where: Where; data: Data }) => {
                const row = table.row as Row | null;
                if (!row || !rowMatches(row, where)) return { count: 0 };
                if (typeof data.dailyAnalysesUsed === "number") row.dailyAnalysesUsed = data.dailyAnalysesUsed;
                else if (data.dailyAnalysesUsed) {
                    row.dailyAnalysesUsed += (data.dailyAnalysesUsed.increment ?? 0) - (data.dailyAnalysesUsed.decrement ?? 0);
                }
                if (data.dailyAnalysesDate) row.dailyAnalysesDate = data.dailyAnalysesDate;
                return { count: 1 };
            }),
        },
    },
}));

import { checkAndConsumeQuota, refundQuota } from "./quota.service";

const user = (overrides: Partial<Row> = {}): Row => ({
    id: "user-1",
    role: "HUNTER",
    dailyAnalysesLimit: 20,
    dailyAnalysesUsed: 0,
    dailyAnalysesDate: null,
    ...overrides,
});
const current = () => table.row as Row;

// La medianoche de Argentina es a las 03:00 UTC
const BEFORE_MIDNIGHT = new Date("2026-03-10T02:59:30.000Z");
const AFTER_MIDNIGHT = new Date("2026-03-10T03:00:10.000Z");

beforeEach(() => {
    vi.useFakeTimers();
    table.row = user();
});

afterEach(() => {
    vi.useRealTimers();
});

describe("checkAndConsumeQuota", () => {
    it("informa en qué momento se cobró el análisis", async () => {
        vi.setSystemTime(BEFORE_MIDNIGHT);

        const result = await checkAndConsumeQuota("user-1");

        expect(result).toEqual({ allowed: true, consumed: true, consumedAt: BEFORE_MIDNIGHT });
        expect(current().dailyAnalysesUsed).toBe(1);
    });

    it("a un administrador no le cobra nada", async () => {
        table.row = user({ role: "ADMIN" });

        expect(await checkAndConsumeQuota("user-1")).toEqual({ allowed: true, consumed: false });
    });
});

describe("refundQuota", () => {
    it("devuelve el análisis si el contador sigue siendo el del día en que se cobró", async () => {
        vi.setSystemTime(new Date("2026-03-09T15:00:00.000Z"));
        const first = await checkAndConsumeQuota("user-1");
        vi.setSystemTime(new Date("2026-03-09T15:02:00.000Z"));
        await checkAndConsumeQuota("user-1");
        if (!first.allowed || !first.consumed) throw new Error("el análisis tenía que cobrarse");

        await refundQuota("user-1", first.consumedAt);

        expect(current().dailyAnalysesUsed).toBe(1);
    });

    it("si el contador ya se reinició a la medianoche, no descuenta del día nuevo", async () => {
        vi.setSystemTime(BEFORE_MIDNIGHT);
        const hanging = await checkAndConsumeQuota("user-1");
        // Pasada la medianoche argentina otro análisis reinicia el contador en 1
        vi.setSystemTime(AFTER_MIDNIGHT);
        await checkAndConsumeQuota("user-1");
        expect(current().dailyAnalysesUsed).toBe(1);
        if (!hanging.allowed || !hanging.consumed) throw new Error("el análisis tenía que cobrarse");

        // El de antes de la medianoche falla recién ahora
        await refundQuota("user-1", hanging.consumedAt);

        expect(current().dailyAnalysesUsed).toBe(1);
    });

    it("no baja de cero", async () => {
        table.row = user({ dailyAnalysesUsed: 0, dailyAnalysesDate: BEFORE_MIDNIGHT });

        await refundQuota("user-1", BEFORE_MIDNIGHT);

        expect(current().dailyAnalysesUsed).toBe(0);
    });
});
