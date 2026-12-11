import { describe, expect, it } from "vitest";
import { createListingStore } from "./listingStore";
import type { AtsListing } from "./sources";

const listing = (id: string, descriptionLength = 10): AtsListing => ({
    jobs: [
        {
            source: "remotive", externalId: id, title: "Full Stack Developer", company: "Acme", url: `https://remotive.com/${id}`,
            applyUrl: null, description: "x".repeat(descriptionLength), location: null,
        },
    ],
    openIds: null,
});

/** Un reloj que el test mueve a mano. */
const clock = () => {
    let time = 1_000_000;
    return { now: () => time, advance: (ms: number) => (time += ms) };
};

describe("createListingStore", () => {
    it("devuelve lo guardado mientras no venza", () => {
        const { now, advance } = clock();
        const store = createListingStore({ ttlMs: 1_000, maxEntries: 10, maxChars: 1_000_000, now });
        const remotive = listing("1");

        store.set("remotive", remotive);
        advance(999);

        expect(store.get("remotive")).toBe(remotive);
        expect(store.get("jobicy")).toBeUndefined();
    });

    it("lo vencido ya no se devuelve: hay que pedirlo de nuevo", () => {
        const { now, advance } = clock();
        const store = createListingStore({ ttlMs: 1_000, maxEntries: 10, maxChars: 1_000_000, now });

        store.set("remotive", listing("1"));
        advance(1_000);

        expect(store.get("remotive")).toBeUndefined();
    });

    it("guardar de nuevo la misma clave renueva el plazo", () => {
        const { now, advance } = clock();
        const store = createListingStore({ ttlMs: 1_000, maxEntries: 10, maxChars: 1_000_000, now });
        const fresh = listing("2");

        store.set("remotive", listing("1"));
        advance(900);
        store.set("remotive", fresh);
        advance(900);

        expect(store.get("remotive")).toBe(fresh);
    });

    it("no guarda más que una cantidad de fuentes: saca primero lo más viejo", () => {
        const { now } = clock();
        const store = createListingStore({ ttlMs: 1_000, maxEntries: 2, maxChars: 1_000_000, now });

        store.set("greenhouse:a", listing("a"));
        store.set("greenhouse:b", listing("b"));
        store.set("greenhouse:c", listing("c"));

        expect(store.get("greenhouse:a")).toBeUndefined();
        expect(store.get("greenhouse:b")).toBeDefined();
        expect(store.get("greenhouse:c")).toBeDefined();
    });

    it("tampoco pasa de un tamaño total: lo que no entra desplaza a lo más viejo", () => {
        const { now } = clock();
        const store = createListingStore({ ttlMs: 1_000, maxEntries: 10, maxChars: 5_000, now });

        store.set("greenhouse:a", listing("a", 2_000));
        store.set("greenhouse:b", listing("b", 2_000));
        store.set("greenhouse:c", listing("c", 2_000));

        expect(store.get("greenhouse:a")).toBeUndefined();
        expect(store.get("greenhouse:b")).toBeDefined();
        expect(store.get("greenhouse:c")).toBeDefined();
    });

    it("una lista que sola pasa del tamaño total no se guarda ni desplaza a las demás", () => {
        const { now } = clock();
        const store = createListingStore({ ttlMs: 1_000, maxEntries: 10, maxChars: 5_000, now });

        store.set("greenhouse:a", listing("a", 2_000));
        store.set("greenhouse:enorme", listing("enorme", 50_000));

        expect(store.get("greenhouse:enorme")).toBeUndefined();
        expect(store.get("greenhouse:a")).toBeDefined();
    });

    it("al guardar se va lo vencido, aunque nadie lo haya vuelto a pedir", () => {
        const { now, advance } = clock();
        const store = createListingStore({ ttlMs: 1_000, maxEntries: 10, maxChars: 1_000_000, now });

        store.set("greenhouse:a", listing("a"));
        advance(1_500);
        store.set("greenhouse:b", listing("b"));

        expect(store.size()).toBe(1);
    });
});
