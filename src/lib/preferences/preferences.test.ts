import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({
    searchPreference: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ default: db }));

// Lo que corre dentro del candado del perfil usa este cliente, no el global
const tx = vi.hoisted(() => ({ searchPreference: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() } }));
const lock = vi.hoisted(() => ({ withProfileLock: vi.fn() }));
vi.mock("@/lib/profileLock", () => lock);

const dictionary = vi.hoisted(() => ({ detectKeywords: vi.fn() }));
vi.mock("@/lib/keywords/dictionary", () => dictionary);

import { LIMITS } from "@/lib/validation";
import { confirmSuggestedPreference, deletePreference, dismissSuggestedPreference, loadPreferenceRules, savePreference } from "./preferences";

beforeEach(() => {
    vi.clearAllMocks();
    tx.searchPreference.count.mockResolvedValue(0);
    lock.withProfileLock.mockImplementation((_profileId: string, fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
});

describe("savePreference", () => {
    it("guarda el valor como vino y la clave normalizada", async () => {
        tx.searchPreference.findUnique.mockResolvedValue(null);
        tx.searchPreference.create.mockResolvedValue({ id: "p1" });

        const result = await savePreference("profile-1", { kind: "AVOID_TECH", value: " PHP ", origin: "LEARNED", note: "Descartaste Ready" });

        expect(result).toEqual({ ok: true, data: { id: "p1", value: "PHP", created: true } });
        expect(tx.searchPreference.create).toHaveBeenCalledWith({
            data: { profileId: "profile-1", kind: "AVOID_TECH", value: "PHP", valueKey: "php", origin: "LEARNED", note: "Descartaste Ready" },
            select: { id: true },
        });
    });

    it("no duplica una preferencia que ya estaba, aunque cambie la escritura", async () => {
        tx.searchPreference.findUnique.mockResolvedValue({ id: "p1", value: "PHP" });

        const result = await savePreference("profile-1", { kind: "AVOID_TECH", value: "php" });

        expect(result).toEqual({ ok: true, data: { id: "p1", value: "PHP", created: false } });
        expect(tx.searchPreference.findUnique).toHaveBeenCalledWith(
            expect.objectContaining({ where: { profileId_kind_valueKey: { profileId: "profile-1", kind: "AVOID_TECH", valueKey: "php" } } })
        );
        expect(tx.searchPreference.create).not.toHaveBeenCalled();
    });

    it("una sugerencia del agente se guarda como SUGGESTED, y si ya existía no cambia nada", async () => {
        tx.searchPreference.findUnique.mockResolvedValueOnce(null);
        tx.searchPreference.create.mockResolvedValue({ id: "p1" });

        expect(await savePreference("profile-1", { kind: "AVOID_TECH", value: "PHP", origin: "SUGGESTED" })).toEqual({
            ok: true,
            data: { id: "p1", value: "PHP", created: true },
        });
        expect(tx.searchPreference.create.mock.calls[0][0].data.origin).toBe("SUGGESTED");

        // Ya estaba, activa o sugerida: una sugerencia nueva no la toca
        for (const origin of ["USER", "LEARNED", "SUGGESTED"]) {
            tx.searchPreference.findUnique.mockResolvedValueOnce({ id: "p1", value: "PHP", origin });
            expect(await savePreference("profile-1", { kind: "AVOID_TECH", value: "php", origin: "SUGGESTED" })).toEqual({
                ok: true,
                data: { id: "p1", value: "PHP", created: false },
            });
        }
        expect(tx.searchPreference.update).not.toHaveBeenCalled();
        expect(tx.searchPreference.create).toHaveBeenCalledTimes(1);
    });

    it("si el usuario guarda o aprende algo que estaba solo sugerido, la sugerencia pasa a estar activa", async () => {
        tx.searchPreference.findUnique.mockResolvedValue({ id: "p1", value: "PHP", origin: "SUGGESTED" });

        const learned = await savePreference("profile-1", { kind: "AVOID_TECH", value: "php", origin: "LEARNED", note: "Descartaste Ready" });
        const typed = await savePreference("profile-1", { kind: "AVOID_TECH", value: "php" });

        // Cuenta como recién guardada: desde ahora la búsqueda la aplica
        expect(learned).toEqual({ ok: true, data: { id: "p1", value: "PHP", created: true } });
        expect(typed).toEqual({ ok: true, data: { id: "p1", value: "PHP", created: true } });
        expect(tx.searchPreference.update.mock.calls.map(([call]) => call)).toEqual([
            { where: { id: "p1" }, data: { origin: "LEARNED", note: "Descartaste Ready" } },
            { where: { id: "p1" }, data: { origin: "USER" } },
        ]);
        expect(tx.searchPreference.create).not.toHaveBeenCalled();
    });

    it("sin poder confirmar sugerencias (el agente), una que estaba sugerida no se activa: se avisa que sigue sugerida", async () => {
        tx.searchPreference.findUnique.mockResolvedValue({ id: "p1", value: "PHP", origin: "SUGGESTED" });

        const result = await savePreference("profile-1", { kind: "AVOID_TECH", value: "php", origin: "USER" }, { confirmsSuggested: false });

        expect(result).toEqual({ ok: true, data: { id: "p1", value: "PHP", created: false, suggested: true } });
        expect(tx.searchPreference.update).not.toHaveBeenCalled();
        expect(tx.searchPreference.create).not.toHaveBeenCalled();
    });

    it("respeta el máximo de preferencias y rechaza un valor vacío", async () => {
        tx.searchPreference.findUnique.mockResolvedValue(null);
        tx.searchPreference.count.mockResolvedValue(LIMITS.preferences);
        expect((await savePreference("profile-1", { kind: "AVOID_COMPANY", value: "Fueled" })).ok).toBe(false);

        expect(await savePreference("profile-1", { kind: "AVOID_COMPANY", value: "   " })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    });

    it("busca, cuenta y crea dentro del candado del perfil, con el cliente de la transacción", async () => {
        tx.searchPreference.findUnique.mockResolvedValue(null);
        tx.searchPreference.create.mockResolvedValue({ id: "p1" });

        await savePreference("profile-1", { kind: "AVOID_TECH", value: "PHP" });

        expect(lock.withProfileLock).toHaveBeenCalledWith("profile-1", expect.any(Function));
        expect(tx.searchPreference.count).toHaveBeenCalledWith({ where: { profileId: "profile-1" } });
        expect(tx.searchPreference.create).toHaveBeenCalledTimes(1);
        expect(db.searchPreference.findUnique).not.toHaveBeenCalled();
        expect(db.searchPreference.count).not.toHaveBeenCalled();
        expect(db.searchPreference.create).not.toHaveBeenCalled();
    });

    it("un valor vacío se rechaza sin pedir el candado", async () => {
        await savePreference("profile-1", { kind: "AVOID_TECH", value: "   " });
        expect(lock.withProfileLock).not.toHaveBeenCalled();
    });
});

describe("deletePreference", () => {
    it("borra solo dentro del perfil", async () => {
        db.searchPreference.deleteMany.mockResolvedValue({ count: 0 });
        expect(await deletePreference("profile-1", "p-de-otro")).toBe(false);
        expect(db.searchPreference.deleteMany).toHaveBeenCalledWith({ where: { id: "p-de-otro", profileId: "profile-1" } });
    });
});

describe("sugerencias del agente", () => {
    it("confirmar una sugerencia la deja activa (LEARNED), solo si es del perfil y sigue sugerida", async () => {
        db.searchPreference.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

        expect(await confirmSuggestedPreference("profile-1", "p1")).toBe(true);
        expect(await confirmSuggestedPreference("profile-1", "p-de-otro")).toBe(false);
        expect(db.searchPreference.updateMany.mock.calls[0][0]).toEqual({
            where: { id: "p1", profileId: "profile-1", origin: "SUGGESTED" },
            data: { origin: "LEARNED" },
        });
    });

    it("descartar una sugerencia la borra, y no borra una preferencia activa", async () => {
        db.searchPreference.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

        expect(await dismissSuggestedPreference("profile-1", "p1")).toBe(true);
        expect(await dismissSuggestedPreference("profile-1", "p-activa")).toBe(false);
        expect(db.searchPreference.deleteMany.mock.calls[0][0]).toEqual({ where: { id: "p1", profileId: "profile-1", origin: "SUGGESTED" } });
    });
});

describe("loadPreferenceRules", () => {
    it("la búsqueda no aplica las sugerencias del agente que el usuario todavía no confirmó", async () => {
        db.searchPreference.findMany.mockResolvedValue([]);

        await loadPreferenceRules("profile-1");

        expect(db.searchPreference.findMany.mock.calls[0][0].where).toEqual({ profileId: "profile-1", origin: { not: "SUGGESTED" } });
    });

    it("traduce las tecnologías al diccionario y normaliza las empresas", async () => {
        db.searchPreference.findMany.mockResolvedValue([
            { kind: "AVOID_TECH", value: "PHP", valueKey: "php" },
            { kind: "AVOID_TECH", value: "Golang", valueKey: "golang" },
            { kind: "AVOID_COMPANY", value: "Fueled", valueKey: "fueled" },
            { kind: "AVOID_PHRASE", value: "talent pool", valueKey: "talent pool" },
        ]);
        dictionary.detectKeywords.mockImplementation(async (text: string) =>
            text === "PHP" ? [{ id: "kw-php", name: "PHP", category: "LENGUAJE", count: 1 }] : []
        );

        const rules = await loadPreferenceRules("profile-1");

        expect(rules.avoidTechNames).toEqual(["PHP", "Golang"]);
        expect(rules.avoidTechKeywordIds).toEqual(new Set(["kw-php"]));
        expect(rules.avoidCompanyKeys).toEqual(new Set(["fueled"]));
        expect(rules.avoidPhrases).toEqual(["talent pool"]);
    });

    it("sin preferencias no consulta el diccionario", async () => {
        db.searchPreference.findMany.mockResolvedValue([]);
        const rules = await loadPreferenceRules("profile-1");
        expect(rules.avoidTechKeywordIds.size).toBe(0);
        expect(dictionary.detectKeywords).not.toHaveBeenCalled();
    });
});
