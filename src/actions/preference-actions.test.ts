import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    findProfile: vi.fn(),
    revalidatePath: vi.fn(),
    confirmSuggestedPreference: vi.fn(),
    dismissSuggestedPreference: vi.fn(),
    deletePreference: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ default: { profile: { findUnique: mocks.findProfile } } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/preferences/preferences", () => ({
    confirmSuggestedPreference: mocks.confirmSuggestedPreference,
    dismissSuggestedPreference: mocks.dismissSuggestedPreference,
    savePreference: vi.fn(),
    deletePreference: mocks.deletePreference,
}));

import { confirmPreferenceSuggestion, dismissPreferenceSuggestion, removePreference } from "./preference-actions";

beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    mocks.findProfile.mockResolvedValue({ id: "profile-1" });
    mocks.confirmSuggestedPreference.mockResolvedValue(true);
    mocks.dismissSuggestedPreference.mockResolvedValue(true);
});

const actions = [
    { name: "confirmar", run: confirmPreferenceSuggestion, lib: mocks.confirmSuggestedPreference },
    { name: "descartar", run: dismissPreferenceSuggestion, lib: mocks.dismissSuggestedPreference },
];

describe.each(actions)("$name una sugerencia del agente", ({ run, lib }) => {
    it("actúa sobre el perfil de la sesión, nunca sobre uno que venga en el pedido", async () => {
        const result = await run("pref-1");

        expect(result).toEqual({ ok: true, data: undefined });
        expect(mocks.findProfile).toHaveBeenCalledWith({ where: { userId: "user-1" }, select: { id: true } });
        expect(lib).toHaveBeenCalledWith("profile-1", "pref-1");
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/user/queue");
    });

    it("sin sesión no hace nada", async () => {
        mocks.auth.mockResolvedValue(null);

        await expect(run("pref-1")).rejects.toThrow("Unauthorized");
        expect(lib).not.toHaveBeenCalled();
    });

    it("rechaza un id que no es un texto corto, sin tocar la base", async () => {
        const invalid = [undefined, null, "", 7, { not: "" }, ["pref-1"], "x".repeat(101)];
        for (const id of invalid) {
            expect(await run(id as never)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(lib).not.toHaveBeenCalled();
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it("avisa si la sugerencia no es del perfil o ya no está sugerida", async () => {
        lib.mockResolvedValue(false);

        expect(await run("pref-de-otro")).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });
});

describe("removePreference", () => {
    it("borra la preferencia del perfil de la sesión", async () => {
        mocks.deletePreference.mockResolvedValue(true);

        expect(await removePreference("pref-1")).toEqual({ ok: true, data: undefined });
        expect(mocks.deletePreference).toHaveBeenCalledWith("profile-1", "pref-1");
    });

    it("rechaza un id que no es un texto corto, sin tocar la base: sin id se borrarían todas", async () => {
        for (const id of [undefined, null, "", 7, { not: "" }, ["pref-1"], "x".repeat(101)]) {
            expect(await removePreference(id as never)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(mocks.deletePreference).not.toHaveBeenCalled();
    });
});
