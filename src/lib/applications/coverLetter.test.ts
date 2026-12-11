import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
    jobApplication: { findFirst: vi.fn() },
    coverLetter: { count: vi.fn(), findMany: vi.fn(), upsert: vi.fn() },
    cV: { findFirst: vi.fn() },
    usageLog: { create: vi.fn(), count: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ default: db }));
const postToMcp = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ia/client", () => ({ postToMcp }));
const detectKeywords = vi.hoisted(() => vi.fn());
vi.mock("@/lib/keywords/dictionary", () => ({ detectKeywords }));
const rateLimit = vi.hoisted(() => ({ isRateLimitedShared: vi.fn() }));
vi.mock("@/lib/rateLimit", () => rateLimit);
// El candado por perfil corre la función con una transacción: acá, con la misma base simulada
const withProfileLock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/profileLock", () => ({ withProfileLock }));
const hasStorageFor = vi.hoisted(() => vi.fn());
vi.mock("@/lib/storageQuota", async (original) => ({ ...(await original<object>()), hasStorageFor }));

import { generateCoverLetterForApplication, reviewCoverLetterForApplication, saveCoverLetterForApplication } from "./coverLetter";

// Diccionario de prueba: lo que detectKeywords reconoce en un texto
const SKILLS = [
    { id: "go", name: "Go", pattern: /\bGo\b/ },
    { id: "react", name: "React", pattern: /React/ },
    { id: "node", name: "Node.js", pattern: /\bNode/ },
    { id: "prisma", name: "Prisma", pattern: /Prisma/ },
];
const fakeDetect = async (text: string) =>
    SKILLS.filter((skill) => skill.pattern.test(text)).map((skill) => ({ id: skill.id, name: skill.name, category: "TECH", count: 1 }));

const CLEAN = "Hola equipo de Acme,\n\n" + "En KeyWords armé el pipeline de keywords con Node y Prisma. ".repeat(4) + "\n\nSergio";
const WITH_TELLS = "Hola equipo de Acme,\n\n" + "I am thrilled to leverage my experience. ".repeat(6) + "\n\nSergio";
const ENGLISH = "Hi Acme team,\n\n" + "In KeyWords I built the keyword pipeline with Node and Prisma for the team. ".repeat(4) + "\n\nSergio";
const CLAIMS_GO = "Hola equipo de Acme,\n\n" + "Tengo experiencia con Go y con Node en el equipo de KeyWords. ".repeat(4) + "\n\nSergio";
// En castellano y sin tecnologías de más: lo único que tiene son muletillas
const ONLY_TELLS = "Hola equipo de Acme,\n\n" + "Soy un desarrollador apasionado y proactivo que trabaja con Node y Prisma en el equipo de KeyWords. ".repeat(4) + "\n\nSergio";
const WITH_LINK = `${CLEAN}\n\nMás información en https://sitio-ajeno.example/oferta`;
const GO_WARNING = "Nombra tecnologías que no están en tu CV: Go.";
const LINK_WARNING = "Incluye links o datos de contacto que no están en tu CV ni en tu carta modelo: https://sitio-ajeno.example/oferta.";

const offer = (jobDescription: string, extra: Record<string, unknown> = {}) =>
    db.jobApplication.findFirst.mockResolvedValue({
        jobTitle: "Full Stack Developer", company: "Acme", jobDescription, coverLetter: null, cvVariant: null,
        status: "APPROVED", appliedAt: null,
        profile: { userId: "user-1", user: { name: "Sergio" } },
        ...extra,
    });

beforeEach(() => {
    vi.clearAllMocks();
    offer("React y Node para el equipo de pagos");
    db.coverLetter.count.mockResolvedValue(0);
    db.usageLog.create.mockResolvedValue({ id: "use-1" });
    db.usageLog.count.mockResolvedValue(1);
    db.usageLog.delete.mockResolvedValue({});
    db.coverLetter.findMany.mockResolvedValue([]);
    db.cV.findFirst.mockResolvedValue({ text: "Sergio. Node, React y Prisma en KeyWords." });
    db.coverLetter.upsert.mockResolvedValue({});
    detectKeywords.mockImplementation(fakeDetect);
    rateLimit.isRateLimitedShared.mockResolvedValue(false);
    withProfileLock.mockImplementation(async (_profileId: string, fn: (tx: typeof db) => unknown) => fn(db));
    hasStorageFor.mockResolvedValue(true);
});

const savedText = () => db.coverLetter.upsert.mock.calls[0][0].create.text;

describe("generateCoverLetterForApplication", () => {
    it("guarda la carta al primer intento si no tiene muletillas", async () => {
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toEqual({ ok: true, data: { text: CLEAN, warnings: [] } });
        expect(postToMcp).toHaveBeenCalledTimes(1);
        expect(savedText()).toBe(CLEAN);
    });

    it("reintenta una vez pidiendo evitar las muletillas y guarda la versión limpia", async () => {
        postToMcp.mockResolvedValueOnce({ text: WITH_TELLS, providerId: "groq" }).mockResolvedValueOnce({ text: CLEAN, providerId: "gemini" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(postToMcp).toHaveBeenCalledTimes(2);
        expect(postToMcp.mock.calls[1][0]).toContain("La versión anterior usó: I am thrilled/excited, leverage.");
        expect(result).toEqual({ ok: true, data: { text: CLEAN, warnings: [] } });
        expect(savedText()).toBe(CLEAN);
    });

    it("si el reintento no mejora, guarda la primera versión", async () => {
        postToMcp.mockResolvedValue({ text: WITH_TELLS, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result.ok).toBe(true);
        expect(savedText()).toBe(WITH_TELLS);
    });

    it("si el reintento falla, guarda la primera versión", async () => {
        postToMcp.mockResolvedValueOnce({ text: WITH_TELLS, providerId: "groq" }).mockRejectedValueOnce(new Error("timeout"));

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result.ok).toBe(true);
        expect(savedText()).toBe(WITH_TELLS);
    });

    it("pide la carta en el idioma de la oferta y usa la carta modelo de ese idioma", async () => {
        offer("We are looking for a developer to join our team and build the tools our customers use.");
        db.coverLetter.findMany.mockResolvedValue([
            { text: "Hola equipo, soy desarrollador y trabajo con React en el Instituto de Ayuda Financiera." },
            { text: "Hi team, I'm a developer and I work with React at the Instituto de Ayuda Financiera." },
        ]);
        postToMcp.mockResolvedValue({ text: ENGLISH, providerId: "groq" });

        await generateCoverLetterForApplication("profile-1", "app-1");

        const prompt = postToMcp.mock.calls[0][0];
        expect(prompt).toContain("Escribila en inglés");
        expect(prompt).toContain("Hi team, I'm a developer");
        expect(prompt).not.toContain("Hola equipo, soy desarrollador");
        expect(postToMcp).toHaveBeenCalledTimes(1);
    });

    it("le dice qué tecnologías de la oferta no están en el CV", async () => {
        offer("Buscamos un desarrollador con Go y React para el equipo de pagos");
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });

        await generateCoverLetterForApplication("profile-1", "app-1");

        expect(postToMcp.mock.calls[0][0]).toContain("La oferta pide Go y el CV no los menciona");
    });

    it("si la carta nombra una tecnología que no está en el CV, la pide de nuevo y guarda la corregida", async () => {
        postToMcp.mockResolvedValueOnce({ text: CLAIMS_GO, providerId: "groq" }).mockResolvedValueOnce({ text: CLEAN, providerId: "gemini" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(postToMcp).toHaveBeenCalledTimes(2);
        expect(postToMcp.mock.calls[1][0]).toContain("nombró tecnologías que no están en el CV (Go)");
        expect(result).toEqual({ ok: true, data: { text: CLEAN, warnings: [] } });
    });

    it("si la carta sale en otro idioma, la pide de nuevo y guarda la del idioma correcto", async () => {
        offer("We are looking for a developer to join our team and build the tools our customers use.");
        postToMcp.mockResolvedValueOnce({ text: CLEAN, providerId: "groq" }).mockResolvedValueOnce({ text: ENGLISH, providerId: "gemini" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(postToMcp.mock.calls[1][0]).toContain("La versión anterior no estaba en inglés.");
        expect(result).toEqual({ ok: true, data: { text: ENGLISH, warnings: [] } });
    });

    it("regenerar la misma carta cuenta para el tope diario: pasado el tope no llama a la IA", async () => {
        // La misma oferta regenerada muchas veces deja una sola fila de carta, pero cada pedido queda registrado
        db.usageLog.count.mockResolvedValue(61);
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1", { overwrite: true });

        expect(result).toMatchObject({ ok: false, code: "LIMIT_REACHED" });
        expect(postToMcp).not.toHaveBeenCalled();
        expect(db.usageLog.create).toHaveBeenCalledWith({ data: { userId: "user-1", action: "GENERATE_COVER_LETTER" }, select: { id: true } });
        // El pedido rechazado no ocupa cupo
        expect(db.usageLog.delete).toHaveBeenCalledWith({ where: { id: "use-1" } });
    });

    it("si la IA no responde, el pedido no cuenta para el tope", async () => {
        postToMcp.mockRejectedValue(new Error("timeout"));

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toMatchObject({ ok: false, code: "AI_SERVICE_UNAVAILABLE" });
        expect(db.usageLog.delete).toHaveBeenCalledWith({ where: { id: "use-1" } });
    });

    it("si la IA respondió una carta inutilizable, el pedido cuenta igual para el tope", async () => {
        postToMcp.mockResolvedValue({ text: "", providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toMatchObject({ ok: false, code: "AI_INVALID" });
        expect(db.usageLog.delete).not.toHaveBeenCalled();
    });

    it("sin CV no se llama a la IA y el pedido no cuenta para el tope", async () => {
        db.cV.findFirst.mockResolvedValue(null);

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toMatchObject({ ok: false, code: "NO_CV" });
        expect(postToMcp).not.toHaveBeenCalled();
        expect(db.usageLog.delete).toHaveBeenCalledWith({ where: { id: "use-1" } });
    });

    it("pasado el tope de intentos por hora no llama a la IA ni registra el pedido", async () => {
        rateLimit.isRateLimitedShared.mockResolvedValue(true);

        const result = await generateCoverLetterForApplication("profile-1", "app-1", { overwrite: true });

        expect(result).toMatchObject({ ok: false, code: "RATE_LIMITED" });
        expect(rateLimit.isRateLimitedShared).toHaveBeenCalledWith("cover-letter:profile-1", 30, 60 * 60 * 1000);
        expect(postToMcp).not.toHaveBeenCalled();
        expect(db.usageLog.create).not.toHaveBeenCalled();
    });

    it("una ráfaga de cartas del mismo perfil se frena por minuto, sin llamar a la IA ni registrar el pedido", async () => {
        rateLimit.isRateLimitedShared.mockImplementation(async (key: string) => key.startsWith("cover-letter-burst:"));

        const result = await generateCoverLetterForApplication("profile-1", "app-1", { overwrite: true });

        expect(result).toMatchObject({ ok: false, code: "RATE_LIMITED" });
        expect(rateLimit.isRateLimitedShared).toHaveBeenCalledWith("cover-letter-burst:profile-1", 6, 60 * 1000);
        expect(postToMcp).not.toHaveBeenCalled();
        expect(db.usageLog.create).not.toHaveBeenCalled();
    });

    it("devolver una carta que ya existe no cuenta como intento", async () => {
        db.jobApplication.findFirst.mockResolvedValue({
            jobTitle: "Full Stack Developer", company: "Acme", jobDescription: "React y Node para el equipo de pagos", coverLetter: { text: CLEAN }, cvVariant: null,
            profile: { userId: "user-1", user: { name: "Sergio" } },
        });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toEqual({ ok: true, data: { text: CLEAN, warnings: [] } });
        expect(rateLimit.isRateLimitedShared).not.toHaveBeenCalled();
        expect(db.usageLog.create).not.toHaveBeenCalled();
    });

    it("una carta generada queda registrada y no se borra", async () => {
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });

        await generateCoverLetterForApplication("profile-1", "app-1");

        expect(db.usageLog.create).toHaveBeenCalledTimes(1);
        expect(db.usageLog.delete).not.toHaveBeenCalled();
    });

    it("si no puede leer el diccionario, genera la carta igual", async () => {
        detectKeywords.mockRejectedValue(new Error("db down"));
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toEqual({ ok: true, data: { text: CLEAN, warnings: [] } });
        expect(postToMcp).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["enviada", { status: "APPLIED", appliedAt: new Date("2026-12-01T10:00:00.000Z") }],
        ["en entrevista", { status: "INTERVIEW", appliedAt: null }],
        ["trabada pero con fecha de envío", { status: "NEEDS_USER", appliedAt: new Date("2026-12-01T10:00:00.000Z") }],
    ])("regenerar no pisa la carta de una postulación %s ni gasta un pedido a la IA", async (_label, state) => {
        offer("React y Node", { ...state, coverLetter: { text: "La carta que recibió la empresa" } });

        const result = await generateCoverLetterForApplication("profile-1", "app-1", { overwrite: true });

        expect(result).toMatchObject({ ok: false, code: "NOT_EDITABLE" });
        expect(postToMcp).not.toHaveBeenCalled();
        expect(db.usageLog.create).not.toHaveBeenCalled();
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    it("si la postulación se envió mientras la IA escribía, la carta regenerada no pisa la que quedó registrada", async () => {
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });
        // Al pedirla seguía aprobada; cuando la IA termina, el agente ya registró el envío con su carta
        db.jobApplication.findFirst.mockResolvedValueOnce({
            jobTitle: "Full Stack Developer", company: "Acme", jobDescription: "React y Node", coverLetter: { text: "Borrador" }, cvVariant: null,
            status: "APPROVED", appliedAt: null, profile: { userId: "user-1", user: { name: "Sergio" } },
        });
        db.jobApplication.findFirst.mockResolvedValueOnce({ status: "APPLIED", appliedAt: new Date("2026-12-10T15:00:00.000Z") });

        const result = await generateCoverLetterForApplication("profile-1", "app-1", { overwrite: true });

        expect(result).toMatchObject({ ok: false, code: "NOT_EDITABLE" });
        expect(withProfileLock).toHaveBeenCalledWith("profile-1", expect.any(Function));
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    it("la carta generada se guarda con el candado del perfil y contando el espacio, también cuando no reemplaza a otra", async () => {
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toMatchObject({ ok: true });
        expect(withProfileLock).toHaveBeenCalledWith("profile-1", expect.any(Function));
        expect(hasStorageFor).toHaveBeenCalledWith(db, "profile-1", Buffer.byteLength(CLEAN, "utf8"));
    });

    it("no guarda la carta generada si la cuenta llegó al máximo de espacio", async () => {
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });
        hasStorageFor.mockResolvedValue(false);

        for (const opts of [{}, { overwrite: true }]) {
            expect(await generateCoverLetterForApplication("profile-1", "app-1", opts)).toMatchObject({ ok: false, code: "STORAGE_FULL" });
        }
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    it("al regenerar, del espacio solo se cuenta lo que la carta crece", async () => {
        offer("React y Node para el equipo de pagos", { coverLetter: { text: "ñandú" } });
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });

        await generateCoverLetterForApplication("profile-1", "app-1", { overwrite: true });

        // "ñandú" ocupa 7 bytes en UTF-8
        expect(hasStorageFor).toHaveBeenCalledWith(db, "profile-1", Buffer.byteLength(CLEAN, "utf8") - 7);
        expect(savedText()).toBe(CLEAN);
    });

    it("si la oferta se borró mientras la IA escribía, no intenta guardar la carta", async () => {
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });
        db.jobApplication.findFirst.mockResolvedValueOnce({
            jobTitle: "Full Stack Developer", company: "Acme", jobDescription: "React y Node", coverLetter: null, cvVariant: null,
            status: "APPROVED", appliedAt: null, profile: { userId: "user-1", user: { name: "Sergio" } },
        });
        db.jobApplication.findFirst.mockResolvedValueOnce(null);

        expect(await generateCoverLetterForApplication("profile-1", "app-1")).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    it("rechaza un id que no es un texto sin consultar la base (la acción web recibe lo que mande el navegador)", async () => {
        const result = await generateCoverLetterForApplication("profile-1", { not: "" } as unknown as string, { overwrite: true });

        expect(result).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(db.jobApplication.findFirst).not.toHaveBeenCalled();
    });

    it("sin regenerar, la carta registrada de una enviada se sigue devolviendo tal cual", async () => {
        offer("React y Node", { status: "APPLIED", appliedAt: new Date("2026-12-01T10:00:00.000Z"), coverLetter: { text: CLEAN } });

        expect(await generateCoverLetterForApplication("profile-1", "app-1")).toEqual({ ok: true, data: { text: CLEAN, warnings: [] } });
    });

    it("si el reintento tampoco saca la tecnología que el CV no respalda, guarda la carta y lo avisa", async () => {
        postToMcp.mockResolvedValue({ text: CLAIMS_GO, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(postToMcp).toHaveBeenCalledTimes(2);
        expect(result).toEqual({ ok: true, data: { text: CLAIMS_GO, warnings: [GO_WARNING] } });
        expect(savedText()).toBe(CLAIMS_GO);
    });

    it("si el reintento falla, avisa lo que quedó en la primera versión", async () => {
        postToMcp.mockResolvedValueOnce({ text: CLAIMS_GO, providerId: "groq" }).mockRejectedValueOnce(new Error("timeout"));

        expect(await generateCoverLetterForApplication("profile-1", "app-1")).toEqual({ ok: true, data: { text: CLAIMS_GO, warnings: [GO_WARNING] } });
    });

    it("avisa si la carta quedó en otro idioma que la oferta", async () => {
        offer("We are looking for a developer to join our team and build the tools our customers use.");
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toEqual({ ok: true, data: { text: CLEAN, warnings: ["No quedó en inglés, el idioma de la oferta."] } });
    });

    it("las muletillas disparan el reintento pero no son una advertencia", async () => {
        postToMcp.mockResolvedValue({ text: ONLY_TELLS, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(postToMcp).toHaveBeenCalledTimes(2);
        expect(result).toEqual({ ok: true, data: { text: ONLY_TELLS, warnings: [] } });
    });

    it("si la carta trae un link que no es del candidato, la pide de nuevo sin repetirlo en el pedido y guarda la corregida", async () => {
        postToMcp.mockResolvedValueOnce({ text: WITH_LINK, providerId: "groq" }).mockResolvedValueOnce({ text: CLEAN, providerId: "gemini" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(postToMcp.mock.calls[1][0]).toContain("La versión anterior incluía links o datos de contacto que no están en el CV. Sacalos.");
        // El link pudo venir del texto de la oferta: no vuelve al pedido como parte de las reglas
        expect(postToMcp.mock.calls[1][0]).not.toContain("sitio-ajeno.example");
        expect(result).toEqual({ ok: true, data: { text: CLEAN, warnings: [] } });
    });

    it("si el link ajeno sigue en el reintento, guarda la carta y lo avisa", async () => {
        postToMcp.mockResolvedValue({ text: WITH_LINK, providerId: "groq" });

        expect(await generateCoverLetterForApplication("profile-1", "app-1")).toEqual({ ok: true, data: { text: WITH_LINK, warnings: [LINK_WARNING] } });
    });

    it("un link que está en el CV o en la carta modelo no se avisa", async () => {
        db.cV.findFirst.mockResolvedValue({ text: "Sergio. Node, React y Prisma en KeyWords. github.com/sergio" });
        db.coverLetter.findMany.mockResolvedValue([{ text: "Hola equipo, soy Sergio y mi portfolio está en https://sergio.example/trabajos" }]);
        const letter = `${CLEAN}\n\nMi código: https://github.com/sergio y https://sergio.example/trabajos.`;
        postToMcp.mockResolvedValue({ text: letter, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(postToMcp).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ ok: true, data: { text: letter, warnings: [] } });
    });

    it("al devolver una carta que ya existe también dice lo que la revisión encuentra en ella", async () => {
        offer("React y Node para el equipo de pagos", { coverLetter: { text: CLAIMS_GO } });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toEqual({ ok: true, data: { text: CLAIMS_GO, warnings: [GO_WARNING] } });
        expect(postToMcp).not.toHaveBeenCalled();
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    // Al pedirla no tenía carta; cuando la IA termina, la que está guardada es otra
    const changedWhileWriting = (current: Record<string, unknown>) => {
        db.jobApplication.findFirst.mockResolvedValueOnce({
            jobTitle: "Full Stack Developer", company: "Acme", jobDescription: "React y Node", coverLetter: null, cvVariant: null,
            status: "APPROVED", appliedAt: null, profile: { userId: "user-1", user: { name: "Sergio" } },
        });
        db.jobApplication.findFirst.mockResolvedValueOnce(current);
    };

    it("sin regenerar, si el usuario guardó su carta mientras la IA escribía, no la pisa y devuelve la suya", async () => {
        postToMcp.mockResolvedValue({ text: CLAIMS_GO, providerId: "groq" });
        changedWhileWriting({ status: "APPROVED", appliedAt: null, coverLetter: { text: CLEAN } });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toEqual({ ok: true, data: { text: CLEAN, warnings: [] } });
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    it("sin regenerar, si se registró el envío mientras la IA escribía, la carta enviada queda como estaba", async () => {
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });
        changedWhileWriting({ status: "APPLIED", appliedAt: new Date("2026-12-10T15:00:00.000Z"), coverLetter: { text: "La carta enviada" } });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toMatchObject({ ok: true, data: { text: "La carta enviada" } });
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    it("sin regenerar, si la oferta salió de la cola mientras la IA escribía, no le agrega una carta que nunca se mandó", async () => {
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });
        changedWhileWriting({ status: "SKIPPED", appliedAt: null, coverLetter: null });

        expect(await generateCoverLetterForApplication("profile-1", "app-1")).toMatchObject({ ok: false, code: "NOT_EDITABLE" });
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    it.each([
        ["enviada", { status: "APPLIED", appliedAt: new Date("2026-12-01T10:00:00.000Z") }],
        ["descartada", { status: "SKIPPED", appliedAt: null }],
    ])("sin regenerar, una postulación %s sin carta no genera una ni gasta un pedido a la IA", async (_label, state) => {
        offer("React y Node", state);

        expect(await generateCoverLetterForApplication("profile-1", "app-1")).toMatchObject({ ok: false, code: "NOT_EDITABLE" });
        expect(postToMcp).not.toHaveBeenCalled();
        expect(db.usageLog.create).not.toHaveBeenCalled();
    });

    it("con la cuenta llena no llama a la IA ni registra el pedido", async () => {
        hasStorageFor.mockResolvedValue(false);

        for (const opts of [{}, { overwrite: true }]) {
            expect(await generateCoverLetterForApplication("profile-1", "app-1", opts)).toMatchObject({ ok: false, code: "STORAGE_FULL" });
        }
        expect(hasStorageFor).toHaveBeenCalledWith(db, "profile-1", 20_000 * 3);
        expect(postToMcp).not.toHaveBeenCalled();
        expect(db.usageLog.create).not.toHaveBeenCalled();
    });

    it("al regenerar, el chequeo previo de espacio descuenta la carta que se reemplaza", async () => {
        offer("React y Node", { coverLetter: { text: "ñandú" } });
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });

        await generateCoverLetterForApplication("profile-1", "app-1", { overwrite: true });

        expect(hasStorageFor).toHaveBeenNthCalledWith(1, db, "profile-1", 20_000 * 3 - 7);
    });

    it("si la cuenta se llenó mientras la IA escribía, el pedido no cuenta para el tope", async () => {
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });
        hasStorageFor.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

        expect(await generateCoverLetterForApplication("profile-1", "app-1")).toMatchObject({ ok: false, code: "STORAGE_FULL" });
        expect(db.usageLog.delete).toHaveBeenCalledWith({ where: { id: "use-1" } });
    });

    it("si el modelo copia el marcador del saludo, lo completa con el nombre de la empresa en vez de descartar la carta", async () => {
        const copied = CLEAN.replace("Hola equipo de Acme,", "Hola equipo de <nombre de la empresa>,");
        postToMcp.mockResolvedValue({ text: copied, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toEqual({ ok: true, data: { text: CLEAN, warnings: [] } });
        expect(savedText()).toBe(CLEAN);
    });

    it("también completa el marcador del saludo en el reintento", async () => {
        const copied = CLEAN.replace("Hola equipo de Acme,", "Hi <Nombre de la empresa> team,");
        postToMcp.mockResolvedValueOnce({ text: CLAIMS_GO, providerId: "groq" }).mockResolvedValueOnce({ text: copied, providerId: "gemini" });

        await generateCoverLetterForApplication("profile-1", "app-1");

        expect(savedText()).toBe(CLEAN.replace("Hola equipo de Acme,", "Hi Acme team,"));
    });
});

describe("reviewCoverLetterForApplication", () => {
    it("revisa la carta guardada con las mismas reglas que la generada, sin llamar a la IA ni escribir", async () => {
        offer("React y Node para el equipo de pagos", { coverLetter: { text: `${CLAIMS_GO}\n\nhttps://sitio-ajeno.example/oferta` } });

        const result = await reviewCoverLetterForApplication("profile-1", "app-1");

        expect(result).toEqual({ ok: true, data: { warnings: [GO_WARNING, LINK_WARNING] } });
        expect(db.jobApplication.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "app-1", profileId: "profile-1" } }));
        expect(postToMcp).not.toHaveBeenCalled();
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
        expect(db.usageLog.create).not.toHaveBeenCalled();
    });

    it("una carta que el usuario corrigió a mano deja de tener advertencias", async () => {
        offer("React y Node para el equipo de pagos", { coverLetter: { text: CLEAN } });

        expect(await reviewCoverLetterForApplication("profile-1", "app-1")).toEqual({ ok: true, data: { warnings: [] } });
    });

    it("sin carta, o sin CV con qué compararla, no hay nada que avisar", async () => {
        expect(await reviewCoverLetterForApplication("profile-1", "app-1")).toEqual({ ok: true, data: { warnings: [] } });

        offer("React y Node para el equipo de pagos", { coverLetter: { text: CLAIMS_GO } });
        db.cV.findFirst.mockResolvedValue(null);
        expect(await reviewCoverLetterForApplication("profile-1", "app-1")).toEqual({ ok: true, data: { warnings: [] } });
    });

    it("no revisa una oferta que no es del perfil ni acepta un id que no es un texto", async () => {
        db.jobApplication.findFirst.mockResolvedValue(null);
        expect(await reviewCoverLetterForApplication("profile-1", "app-de-otro")).toMatchObject({ ok: false, code: "NOT_FOUND" });

        db.jobApplication.findFirst.mockClear();
        expect(await reviewCoverLetterForApplication("profile-1", { not: "" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(db.jobApplication.findFirst).not.toHaveBeenCalled();
    });
});

describe("saveCoverLetterForApplication", () => {
    const current = (state: { status: string; appliedAt: Date | null; coverLetter?: { text: string } | null } | null) =>
        db.jobApplication.findFirst.mockResolvedValue(state);

    it("guarda la carta editada de una oferta que sigue en la cola, leyendo el estado con el candado del perfil", async () => {
        current({ status: "APPROVED", appliedAt: null });

        const result = await saveCoverLetterForApplication("profile-1", "app-1", "  Hola equipo de Acme  ");

        expect(result).toEqual({ ok: true, data: undefined });
        expect(withProfileLock).toHaveBeenCalledWith("profile-1", expect.any(Function));
        expect(db.jobApplication.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "app-1", profileId: "profile-1" } }));
        expect(db.coverLetter.upsert).toHaveBeenCalledWith({
            where: { applicationId: "app-1" },
            create: { profileId: "profile-1", applicationId: "app-1", text: "Hola equipo de Acme" },
            update: { text: "Hola equipo de Acme" },
        });
    });

    it.each([
        { status: "APPLIED", appliedAt: new Date("2026-12-01T10:00:00.000Z") },
        { status: "REJECTED", appliedAt: null },
        { status: "NEEDS_USER", appliedAt: new Date("2026-12-01T10:00:00.000Z") },
        { status: "SKIPPED", appliedAt: null },
    ])("no pisa la carta de una postulación $status que ya no es un borrador", async (state) => {
        current(state);

        const result = await saveCoverLetterForApplication("profile-1", "app-1", "Otra carta");

        expect(result).toMatchObject({ ok: false, code: "NOT_EDITABLE" });
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    it("no guarda la carta si la cuenta llegó al máximo de espacio", async () => {
        current({ status: "APPROVED", appliedAt: null, coverLetter: null });
        hasStorageFor.mockResolvedValue(false);

        const result = await saveCoverLetterForApplication("profile-1", "app-1", "Hola equipo de Ñandú");

        expect(result).toMatchObject({ ok: false, code: "STORAGE_FULL" });
        // En bytes UTF-8 y con la transacción del candado: dos guardados simultáneos no leen el mismo uso
        expect(hasStorageFor).toHaveBeenCalledWith(db, "profile-1", "Hola equipo de Ñandú".length + 2);
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    it("al reemplazar una carta solo cuenta lo que crece: acortarla siempre se puede", async () => {
        current({ status: "APPROVED", appliedAt: null, coverLetter: { text: "Una carta bastante más larga que la nueva" } });

        await saveCoverLetterForApplication("profile-1", "app-1", "Hola");

        expect(hasStorageFor).toHaveBeenCalledWith(db, "profile-1", 4 - "Una carta bastante más larga que la nueva".length - 1);
        expect(db.coverLetter.upsert).toHaveBeenCalledTimes(1);
    });

    it("no guarda sobre una oferta que no es del perfil", async () => {
        current(null);

        expect(await saveCoverLetterForApplication("profile-1", "app-de-otro", "Hola")).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect(db.coverLetter.upsert).not.toHaveBeenCalled();
    });

    it("rechaza una carta vacía, demasiado larga o que no es texto, sin consultar la base", async () => {
        for (const text of ["   ", "x".repeat(20_001), 42, null]) {
            expect(await saveCoverLetterForApplication("profile-1", "app-1", text)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        }
        expect(await saveCoverLetterForApplication("profile-1", { id: "app-1" }, "Hola")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
        expect(db.jobApplication.findFirst).not.toHaveBeenCalled();
    });
});
