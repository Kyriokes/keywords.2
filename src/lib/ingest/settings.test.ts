import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ jobSearchSettings: { findUnique: vi.fn() } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { jobSearchSettingsSchema } from "@/lib/validation";
import { SEARCH_DEFAULTS, loadSearchSettings } from "./settings";
import { AGGREGATOR_SOURCES } from "./sources";

describe("portales por defecto", () => {
    it("Bumeran y ZonaJobs arranca apagado", () => {
        expect(SEARCH_DEFAULTS.sources).not.toContain("bumeran");
        expect(SEARCH_DEFAULTS.sources).toContain("remotive");
    });

    it("tampoco se prende solo en un perfil que ya guardó su configuración ni en uno que no", async () => {
        db.jobSearchSettings.findUnique.mockResolvedValueOnce({ sources: ["remotive"] }).mockResolvedValueOnce(null);

        expect((await loadSearchSettings("profile-1")).sources).toEqual(["remotive"]);
        expect((await loadSearchSettings("profile-2")).sources).not.toContain("bumeran");
    });

    it("se pueden guardar todos marcados", () => {
        const sources = jobSearchSettingsSchema.shape.sources.safeParse([...AGGREGATOR_SOURCES]);

        expect(sources.success).toBe(true);
    });
});
