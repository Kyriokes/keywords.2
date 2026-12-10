import { describe, expect, it } from "vitest";
import { claimAppStorage, clearAppStorage } from "./browserStorage";

/** Almacenamiento en memoria con la misma interfaz que el del navegador. */
function fakeStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    return {
        get length() {
            return data.size;
        },
        key: (index: number) => Array.from(data.keys())[index] ?? null,
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
        removeItem: (key: string) => void data.delete(key),
        snapshot: () => Object.fromEntries(data),
    };
}

const SAVED_BY_APP = {
    "stats-storage": '{"state":{"providerStats":{"groq":{"generated":3,"accepted":1,"rejected":0}}},"version":0}',
    "keywords:stats:hidden": '["kw-1","kw-2"]',
    "keywords:stats:unverified": "false",
    "keywords:stats:prompt-cv": "false",
    "keywords:historial:estado": '"APPLIED"',
};

describe("clearAppStorage", () => {
    it("borra todo lo que guardó la app y nada más", () => {
        const storage = fakeStorage({ ...SAVED_BY_APP, "keywords:owner": "user-a", "otra-app": "se queda", theme: "dark" });

        clearAppStorage(storage);

        expect(storage.snapshot()).toEqual({ "otra-app": "se queda", theme: "dark" });
    });
});

describe("claimAppStorage", () => {
    it("vacía lo que dejó otra cuenta y deja el navegador a nombre de quien entró", () => {
        const storage = fakeStorage({ ...SAVED_BY_APP, "keywords:owner": "user-a" });

        expect(claimAppStorage(storage, "user-b")).toBe(true);

        expect(storage.snapshot()).toEqual({ "keywords:owner": "user-b" });
    });

    it("no toca nada si quien entra es quien lo guardó", () => {
        const storage = fakeStorage({ ...SAVED_BY_APP, "keywords:owner": "user-a" });

        expect(claimAppStorage(storage, "user-a")).toBe(false);

        expect(storage.snapshot()).toEqual({ ...SAVED_BY_APP, "keywords:owner": "user-a" });
    });

    it("lo que no se sabe de quién es tampoco se le muestra a quien entra", () => {
        // Datos guardados antes de que el navegador anotara de qué cuenta eran
        const storage = fakeStorage(SAVED_BY_APP);

        expect(claimAppStorage(storage, "user-b")).toBe(true);

        expect(storage.snapshot()).toEqual({ "keywords:owner": "user-b" });
    });
});
