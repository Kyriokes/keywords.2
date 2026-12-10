import { describe, expect, it, vi } from "vitest";
import { describeRestore, parseBackup, restoreBackup, type RestorableBackup } from "./backupRestore";

const stats = { gemini: { generated: 4, accepted: 3, rejected: 1 } };
const file = (content: unknown) => JSON.stringify(content);

describe("parseBackup", () => {
    it("lee los puestos y las estadísticas, y cuenta lo que el archivo trae y no se repone", () => {
        const parsed = parseBackup(
            file({
                applications: [{ id: "a1" }, { id: "a2" }],
                cvs: [{ id: "c1" }],
                positions: ["Frontend Developer"],
                stats,
                timestamp: "2026-01-01T00:00:00.000Z",
            })
        );

        expect(parsed).toEqual({
            ok: true,
            backup: { positions: ["Frontend Developer"], stats, notRestored: { applications: 2, cvs: 1 } },
        });
    });

    it("un archivo sin puestos o sin estadísticas repone solo lo que trae", () => {
        expect(parseBackup(file({ stats }))).toMatchObject({ ok: true, backup: { positions: null, stats } });
        expect(parseBackup(file({ positions: [] }))).toMatchObject({ ok: true, backup: { positions: [], stats: null } });
    });

    it("rechaza lo que no es un backup, sin dejar nada a medio leer", () => {
        for (const text of ["no es json", "null", "[]", '"texto"', file({ timestamp: "x" })]) {
            expect(parseBackup(text)).toMatchObject({ ok: false });
        }
        // Solo postulaciones y CVs: no hay nada que esta restauración pueda reponer
        expect(parseBackup(file({ applications: [{ id: "a1" }], cvs: [] }))).toMatchObject({ ok: false });
    });

    it("rechaza el archivo entero si los puestos no son una lista de textos", () => {
        expect(parseBackup(file({ positions: "Frontend Developer", stats }))).toMatchObject({ ok: false });
        expect(parseBackup(file({ positions: ["Frontend Developer", 7], stats }))).toMatchObject({ ok: false });
    });

    it("rechaza el archivo entero si las estadísticas no tienen la forma esperada", () => {
        const broken = [
            "muchas",
            [1, 2],
            { gemini: { generated: "4", accepted: 3, rejected: 1 } },
            { gemini: { generated: -1, accepted: 0, rejected: 0 } },
            { gemini: { generated: 1.5, accepted: 0, rejected: 0 } },
            { gemini: { generated: 4 } },
            { gemini: null },
            { "<script>": { generated: 1, accepted: 0, rejected: 0 } },
        ];
        for (const value of broken) {
            expect(parseBackup(file({ positions: ["Frontend Developer"], stats: value }))).toMatchObject({ ok: false });
        }
        expect(parseBackup('{"stats":{"__proto__":{"generated":1,"accepted":0,"rejected":0}}}')).toMatchObject({ ok: false });
    });

    it("de cada proveedor se queda solo con los tres contadores", () => {
        const parsed = parseBackup(file({ stats: { gemini: { generated: 4, accepted: 3, rejected: 1, extra: "<b>" } } }));

        expect(parsed).toMatchObject({ ok: true, backup: { stats } });
    });
});

describe("restoreBackup", () => {
    const backup: RestorableBackup = {
        positions: ["Frontend Developer", "Domador de leones"],
        stats,
        notRestored: { applications: 0, cvs: 0 },
    };
    const saved = { ok: true as const, data: { roles: ["Frontend Developer"], dropped: ["Domador de leones"] } };

    it("espera a que se guarden los puestos y recién después repone las estadísticas", async () => {
        const order: string[] = [];
        const result = await restoreBackup(backup, {
            savePositions: async () => {
                await new Promise((resolve) => setTimeout(resolve, 5));
                order.push("puestos");
                return saved;
            },
            importStats: () => order.push("estadísticas"),
        });

        expect(order).toEqual(["puestos", "estadísticas"]);
        expect(result).toEqual({
            ok: true,
            positions: { saved: ["Frontend Developer"], dropped: ["Domador de leones"] },
            statsProviders: 1,
            notRestored: { applications: 0, cvs: 0 },
        });
    });

    it("si el servidor rechaza los puestos no repone nada: las estadísticas quedan como estaban", async () => {
        const importStats = vi.fn();

        const result = await restoreBackup(backup, {
            savePositions: async () => ({ ok: false as const, code: "INVALID_INPUT", message: "Podés guardar hasta 10 puestos." }),
            importStats,
        });

        expect(result).toEqual({ ok: false, message: "No se restauró nada: Podés guardar hasta 10 puestos." });
        expect(importStats).not.toHaveBeenCalled();
    });

    it("si guardar los puestos falla (la red, la sesión) tampoco repone nada", async () => {
        const importStats = vi.fn();

        const result = await restoreBackup(backup, {
            savePositions: async () => {
                throw new Error("Failed to fetch");
            },
            importStats,
        });

        expect(result).toEqual({ ok: false, message: "No se restauró nada: no se pudieron guardar los puestos." });
        expect(importStats).not.toHaveBeenCalled();
    });

    it("no toca lo que el archivo no trae", async () => {
        const savePositions = vi.fn();
        const importStats = vi.fn();

        const result = await restoreBackup(
            { positions: null, stats, notRestored: { applications: 0, cvs: 0 } },
            { savePositions, importStats }
        );

        expect(savePositions).not.toHaveBeenCalled();
        expect(importStats).toHaveBeenCalledWith(stats);
        expect(result).toMatchObject({ ok: true, positions: null, statsProviders: 1 });

        const onlyPositions = await restoreBackup(
            { positions: ["Frontend Developer"], stats: null, notRestored: { applications: 0, cvs: 0 } },
            { savePositions: async () => ({ ok: true as const, data: { roles: ["Frontend Developer"], dropped: [] } }), importStats: vi.fn() }
        );
        expect(onlyPositions).toMatchObject({ ok: true, statsProviders: null });
    });
});

describe("describeRestore", () => {
    it("dice 'restaurado' solo cuando se repuso todo lo que traía el archivo", () => {
        const summary = describeRestore({
            positions: { saved: ["Frontend Developer", "Backend Developer"], dropped: [] },
            statsProviders: 1,
            notRestored: { applications: 0, cvs: 0 },
        });

        expect(summary).toEqual({
            complete: true,
            message: "Backup restaurado: 2 puestos deseados y las estadísticas de 1 proveedor.",
        });
    });

    it("con puestos descartados o datos que no se reponen dice qué se repuso y qué no", () => {
        const summary = describeRestore({
            positions: { saved: ["Frontend Developer"], dropped: ["Domador de leones"] },
            statsProviders: null,
            notRestored: { applications: 120, cvs: 3 },
        });

        expect(summary.complete).toBe(false);
        expect(summary.message).not.toMatch(/Backup restaurado/);
        expect(summary.message).not.toContain("estadísticas de");
        expect(summary.message).toContain("1 puesto deseado");
        expect(summary.message).toContain("Domador de leones");
        expect(summary.message).toContain("120 postulaciones");
        expect(summary.message).toContain("3 CVs");
    });

    it("no nombra los puestos que el archivo no traía", () => {
        const summary = describeRestore({ positions: null, statsProviders: 2, notRestored: { applications: 0, cvs: 0 } });

        expect(summary).toEqual({ complete: true, message: "Backup restaurado: las estadísticas de 2 proveedores." });
    });

    it("si ningún puesto del archivo es un rol, avisa que la lista quedó vacía", () => {
        const summary = describeRestore({
            positions: { saved: [], dropped: ["Domador de leones"] },
            statsProviders: null,
            notRestored: { applications: 0, cvs: 1 },
        });

        expect(summary.complete).toBe(false);
        expect(summary.message).toContain("quedó vacía");
        expect(summary.message).toContain("1 CV ");
    });
});
