import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({ jobApplication: { findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ default: db }));

const dictionary = vi.hoisted(() => ({ detectKeywords: vi.fn() }));
vi.mock("@/lib/keywords/dictionary", () => dictionary);

const preferences = vi.hoisted(() => ({ savePreference: vi.fn() }));
vi.mock("@/lib/preferences/preferences", () => preferences);

import { learnFromSkip, skipApplications, skipData } from "./skip";

const QUEUE = ["READY", "APPROVED", "NEEDS_USER"];

beforeEach(() => {
    vi.clearAllMocks();
    db.jobApplication.updateMany.mockResolvedValue({ count: 1 });
    dictionary.detectKeywords.mockResolvedValue([]);
    preferences.savePreference.mockResolvedValue({ ok: true, data: { id: "p1", value: "PHP", created: true } });
});

describe("skipApplications", () => {
    it("descarta con motivo, suma la línea a las notas y aprende la tecnología", async () => {
        db.jobApplication.findMany.mockResolvedValue([{ id: "app-1", company: "Ready", jobTitle: "Full Stack (Node + PHP)", notes: "Remoto · match 63%" }]);
        dictionary.detectKeywords.mockResolvedValue([{ id: "kw-php", name: "PHP", category: "LENGUAJE", count: 1 }]);

        const result = await skipApplications("profile-1", [{ id: "app-1", reason: "TECH", detail: "php" }], QUEUE);

        expect(db.jobApplication.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: { in: ["app-1"] }, profileId: "profile-1", status: { in: QUEUE } } })
        );
        // La escritura repite el perfil y los estados permitidos: no alcanza con haberlos leído antes
        expect(db.jobApplication.updateMany).toHaveBeenCalledWith({
            where: { id: "app-1", profileId: "profile-1", status: { in: QUEUE } },
            data: {
                status: "SKIPPED",
                approvedBy: null,
                // Si el usuario la devuelve a la cola, la falta que la cerró no cuenta
                linkMissedAt: null,
                skipReason: "TECH",
                skipDetail: "php",
                notes: "Remoto · match 63%\nDescartada: Tecnología que no tenés (php)",
            },
        });
        expect(db.jobApplication.update).not.toHaveBeenCalled();
        expect(preferences.savePreference).toHaveBeenCalledWith("profile-1", {
            kind: "AVOID_TECH",
            value: "PHP",
            origin: "LEARNED",
            note: expect.stringContaining("Descartaste Ready (Full Stack (Node + PHP)) el "),
        });
        expect(result).toEqual({ skipped: ["app-1"], learned: [{ kind: "AVOID_TECH", value: "PHP" }] });
    });

    it("con `unchanged` la escritura exige además que la oferta siga como se la leyó", async () => {
        db.jobApplication.findMany.mockResolvedValue([{ id: "app-1", company: "Ready", jobTitle: "Dev", notes: null }]);
        db.jobApplication.updateMany.mockResolvedValue({ count: 0 });

        const result = await skipApplications("profile-1", [{ id: "app-1", reason: "CLOSED" }], QUEUE, "LEARNED", { applyUrl: "https://x.com/1" });

        expect(db.jobApplication.updateMany.mock.calls[0][0].where).toEqual({
            applyUrl: "https://x.com/1", id: "app-1", profileId: "profile-1", status: { in: QUEUE },
        });
        expect(result.skipped).toEqual([]);
    });

    it("un descarte por empresa aprende la empresa de la oferta cuando no viene el detalle", async () => {
        db.jobApplication.findMany.mockResolvedValue([{ id: "app-2", company: "Fueled", jobTitle: "Full Stack Web Engineer", notes: null }]);
        preferences.savePreference.mockResolvedValue({ ok: true, data: { id: "p2", value: "Fueled", created: true } });

        const result = await skipApplications("profile-1", [{ id: "app-2", reason: "COMPANY" }], QUEUE);

        expect(preferences.savePreference).toHaveBeenCalledWith("profile-1", expect.objectContaining({ kind: "AVOID_COMPANY", value: "Fueled" }));
        expect(result.learned).toEqual([{ kind: "AVOID_COMPANY", value: "Fueled" }]);
    });

    it("una preferencia que ya existía no se cuenta como aprendida", async () => {
        db.jobApplication.findMany.mockResolvedValue([{ id: "app-1", company: "Ready", jobTitle: "Dev", notes: null }]);
        preferences.savePreference.mockResolvedValue({ ok: true, data: { id: "p1", value: "PHP", created: false } });

        const result = await skipApplications("profile-1", [{ id: "app-1", reason: "TECH", detail: "PHP" }], QUEUE);

        expect(result.learned).toEqual([]);
    });

    it("un detalle con varias tecnologías las aprende todas, y solo las tecnologías", async () => {
        db.jobApplication.findMany.mockResolvedValue([{ id: "app-1", company: "Ready", jobTitle: "Backend Developer", notes: null }]);
        dictionary.detectKeywords.mockResolvedValue([
            { id: "kw-java", name: "Java", category: "LENGUAJE", count: 1 },
            { id: "kw-kotlin", name: "Kotlin", category: "LENGUAJE", count: 1 },
            { id: "kw-team", name: "Trabajo en equipo", category: "OTRA", count: 1 },
        ]);
        preferences.savePreference.mockImplementation(async (_profileId: string, input: { value: string }) => ({
            ok: true,
            data: { id: `p-${input.value}`, value: input.value, created: true },
        }));

        const result = await skipApplications("profile-1", [{ id: "app-1", reason: "TECH", detail: "Java o Kotlin, con trabajo en equipo" }], QUEUE);

        expect(preferences.savePreference.mock.calls.map(([, input]) => input.value)).toEqual(["Java", "Kotlin"]);
        expect(result.learned).toEqual([
            { kind: "AVOID_TECH", value: "Java" },
            { kind: "AVOID_TECH", value: "Kotlin" },
        ]);
    });

    it("un detalle que solo nombra metodologías o habilidades no enseña ninguna tecnología", async () => {
        db.jobApplication.findMany.mockResolvedValue([{ id: "app-1", company: "Ready", jobTitle: "Backend Developer", notes: null }]);
        dictionary.detectKeywords.mockResolvedValue([{ id: "kw-scrum", name: "Scrum", category: "METODOLOGIA", count: 1 }]);

        const result = await skipApplications("profile-1", [{ id: "app-1", reason: "TECH", detail: "mucho scrum" }], QUEUE);

        expect(preferences.savePreference).not.toHaveBeenCalled();
        expect(result).toEqual({ skipped: ["app-1"], learned: [] });
    });

    it("un detalle que el diccionario no conoce se guarda como está escrito", async () => {
        db.jobApplication.findMany.mockResolvedValue([{ id: "app-1", company: "Ready", jobTitle: "Backend Developer", notes: null }]);
        preferences.savePreference.mockResolvedValue({ ok: true, data: { id: "p9", value: "Salesforce Apex", created: true } });

        const result = await skipApplications("profile-1", [{ id: "app-1", reason: "TECH", detail: "Salesforce Apex" }], QUEUE);

        expect(preferences.savePreference).toHaveBeenCalledWith("profile-1", expect.objectContaining({ kind: "AVOID_TECH", value: "Salesforce Apex" }));
        expect(result.learned).toEqual([{ kind: "AVOID_TECH", value: "Salesforce Apex" }]);
    });

    it("un descarte hecho por el agente no enseña nada todavía: la preferencia queda como sugerencia", async () => {
        db.jobApplication.findMany.mockResolvedValue([{ id: "app-1", company: "Ready", jobTitle: "Full Stack (Node + PHP)", notes: null }]);
        dictionary.detectKeywords.mockResolvedValue([{ id: "kw-php", name: "PHP", category: "LENGUAJE", count: 1 }]);

        const result = await skipApplications("profile-1", [{ id: "app-1", reason: "TECH", detail: "php" }], QUEUE, "SUGGESTED");

        expect(preferences.savePreference).toHaveBeenCalledWith("profile-1", {
            kind: "AVOID_TECH",
            value: "PHP",
            origin: "SUGGESTED",
            // La nota no dice "descartaste": el descarte lo informó el agente
            note: expect.stringMatching(/^Descartada desde el chat: Ready \(Full Stack \(Node \+ PHP\)\) el /),
        });
        // Se descarta igual; lo que vuelve son las sugerencias nuevas
        expect(result).toEqual({ skipped: ["app-1"], learned: [{ kind: "AVOID_TECH", value: "PHP" }] });
    });

    it("sin motivo descarta igual y no aprende nada", async () => {
        db.jobApplication.findMany.mockResolvedValue([{ id: "app-3", company: null, jobTitle: "Dev", notes: "Remoto" }]);

        const result = await skipApplications("profile-1", [{ id: "app-3" }], QUEUE);

        expect(db.jobApplication.updateMany.mock.calls[0][0].data).toMatchObject({ status: "SKIPPED", skipReason: null, skipDetail: null, notes: "Remoto\nDescartada" });
        expect(preferences.savePreference).not.toHaveBeenCalled();
        expect(result).toEqual({ skipped: ["app-3"], learned: [] });
    });

    it("ignora las ofertas que no son del perfil o no están en un estado permitido", async () => {
        db.jobApplication.findMany.mockResolvedValue([]);
        const result = await skipApplications("profile-1", [{ id: "app-de-otro", reason: "TECH", detail: "Go" }], QUEUE);
        expect(db.jobApplication.updateMany).not.toHaveBeenCalled();
        expect(result).toEqual({ skipped: [], learned: [] });
    });

    it("si la oferta cambió de estado entre la lectura y la escritura, no la pisa ni aprende de ella", async () => {
        // La lectura la vio aprobada; cuando llega la escritura el agente ya la registró como enviada
        db.jobApplication.findMany.mockResolvedValue([
            { id: "app-enviada", company: "Acme", jobTitle: "Dev", notes: null },
            { id: "app-2", company: "Fueled", jobTitle: "Dev", notes: null },
        ]);
        db.jobApplication.updateMany.mockImplementation(async ({ where }: { where: { id: string } }) => ({
            count: where.id === "app-enviada" ? 0 : 1,
        }));
        preferences.savePreference.mockResolvedValue({ ok: true, data: { id: "p2", value: "Fueled", created: true } });

        const result = await skipApplications(
            "profile-1",
            [
                { id: "app-enviada", reason: "COMPANY" },
                { id: "app-2", reason: "COMPANY" },
            ],
            QUEUE
        );

        expect(result).toEqual({ skipped: ["app-2"], learned: [{ kind: "AVOID_COMPANY", value: "Fueled" }] });
        expect(preferences.savePreference).toHaveBeenCalledTimes(1);
        expect(preferences.savePreference).not.toHaveBeenCalledWith("profile-1", expect.objectContaining({ value: "Acme" }));
    });
});

describe("skipData y learnFromSkip (para quien escribe el descarte dentro de su propia transacción)", () => {
    it("skipData arma lo que se escribe: estado, motivo, detalle recortado, línea en las notas y sin aprobación", () => {
        expect(skipData("Remoto", { reason: "LANGUAGE", detail: "  alemán " })).toEqual({
            status: "SKIPPED",
            approvedBy: null,
            linkMissedAt: null,
            skipReason: "LANGUAGE",
            skipDetail: "alemán",
            notes: "Remoto\nDescartada: Pide otro idioma (alemán)",
        });
    });

    it("learnFromSkip guarda la preferencia de un descarte por tecnología o empresa y devuelve lo nuevo", async () => {
        preferences.savePreference.mockResolvedValue({ ok: true, data: { id: "p1", value: "Acme", created: true } });

        expect(await learnFromSkip("profile-1", { reason: "COMPANY" }, { company: "Acme", jobTitle: "Dev" })).toEqual([
            { kind: "AVOID_COMPANY", value: "Acme" },
        ]);
        expect(await learnFromSkip("profile-1", { reason: "SALARY" }, { company: "Acme", jobTitle: "Dev" })).toEqual([]);
        expect(await learnFromSkip("profile-1", {}, { company: "Acme", jobTitle: "Dev" })).toEqual([]);
        expect(preferences.savePreference).toHaveBeenCalledTimes(1);
        expect(preferences.savePreference.mock.calls[0][1]).toMatchObject({ origin: "LEARNED" });
    });

    it("learnFromSkip con origen SUGGESTED guarda la preferencia sin activarla", async () => {
        preferences.savePreference.mockResolvedValue({ ok: true, data: { id: "p1", value: "Acme", created: true } });

        expect(await learnFromSkip("profile-1", { reason: "COMPANY" }, { company: "Acme", jobTitle: "Dev" }, "SUGGESTED")).toEqual([
            { kind: "AVOID_COMPANY", value: "Acme" },
        ]);
        expect(preferences.savePreference.mock.calls[0][1]).toMatchObject({ kind: "AVOID_COMPANY", value: "Acme", origin: "SUGGESTED" });
    });
});
