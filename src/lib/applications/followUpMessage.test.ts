import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// Sin jobApplication.update ni applicationEvent: si el borrador se guardara en algún lado, el test se cae
const db = vi.hoisted(() => ({
    jobApplication: { findFirst: vi.fn() },
    cV: { findFirst: vi.fn() },
    usageLog: { create: vi.fn(), count: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ default: db }));
const postToMcp = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ia/client", () => ({ postToMcp }));
const detectKeywords = vi.hoisted(() => vi.fn());
vi.mock("@/lib/keywords/dictionary", () => ({ detectKeywords }));
const isRateLimitedShared = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rateLimit", () => ({ isRateLimitedShared }));
vi.mock("@/lib/profileLock", () => ({ withProfileLock: vi.fn() }));

import { ProviderTruncatedError } from "@/lib/ia/helpers/classifyProviderError";
import { writeFollowUpDraft } from "./followUpMessage";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

const SKILLS = [
    { id: "go", name: "Go", pattern: /\bGo\b/ },
    { id: "react", name: "React", pattern: /React/ },
    { id: "node", name: "Node.js", pattern: /\bNode/ },
];
const fakeDetect = async (text: string) => SKILLS.filter(({ pattern }) => pattern.test(text)).map(({ id, name }) => ({ id, name, category: "TECH" }));

const message = (sentence: string) => `Hola equipo de Acme,\n\nMe postulé al puesto de React Developer el 15 de diciembre. ${sentence} ¿El puesto sigue abierto?\n\nSergio`;
const CLEAN = message("En KeyWords armé el pipeline de keywords con Node.");
const CLAIMS_GO = message("Trabajé con Go en KeyWords.");
const answer = (body: string) => ({ text: `Asunto: Mi postulación\n\n${body}`, providerId: "groq" });

type Event = { type: string; status: string | null; occurredAt: Date; approximate: boolean; note: string | null };
const event = (type: string, days: number, extra: Partial<Event> = {}): Event => ({ type, status: null, occurredAt: ago(days), approximate: false, note: null, ...extra });

const application = (extra: Record<string, unknown> = {}) =>
    db.jobApplication.findFirst.mockResolvedValue({
        jobTitle: "React Developer",
        company: "Acme",
        jobDescription: "Buscamos React y Go para el equipo de pagos",
        status: "APPLIED",
        date: ago(9),
        appliedAt: ago(9),
        events: [],
        cvVariant: null,
        profile: { userId: "user-1", user: { name: "Sergio" } },
        ...extra,
    });

const write = () => writeFollowUpDraft("profile-1", "app-1", "America/Argentina/Buenos_Aires");
const prompt = (call = 0): string => postToMcp.mock.calls[call][0];

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    application();
    db.cV.findFirst.mockResolvedValue({ text: "Sergio. Node en KeyWords." });
    db.usageLog.create.mockResolvedValue({ id: "use-1" });
    db.usageLog.count.mockResolvedValue(1);
    db.usageLog.delete.mockResolvedValue({});
    detectKeywords.mockImplementation(fakeDetect);
    isRateLimitedShared.mockResolvedValue(false);
    postToMcp.mockResolvedValue(answer(CLEAN));
    return () => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    };
});

describe("writeFollowUpDraft", () => {
    it("devuelve el asunto y el cuerpo por separado, con un solo pedido si salió bien", async () => {
        expect(await write()).toEqual({ ok: true, data: { kind: "FIRST", subject: "Mi postulación", body: CLEAN, warnings: [] } });
        expect(postToMcp).toHaveBeenCalledTimes(1);
        expect(db.jobApplication.findFirst.mock.calls[0][0].where).toEqual({ id: "app-1", profileId: "profile-1" });
    });

    it.each([
        ["el primero, sin seguimientos", {}, "Es el primer mensaje después de postularse"],
        ["el segundo, con uno", { appliedAt: ago(16), events: [event("FOLLOW_UP", 8)] }, "Es el segundo mensaje:"],
        ["agradecer, en entrevista", { status: "INTERVIEW", events: [event("STATUS", 2, { status: "INTERVIEW" })] }, "Es un agradecimiento después de una entrevista"],
        [
            "el segundo hablando de la entrevista",
            { status: "INTERVIEW", appliedAt: ago(20), events: [event("STATUS", 12, { status: "INTERVIEW" }), event("FOLLOW_UP", 8)] },
            "Es el segundo mensaje después de una entrevista",
        ],
    ])("calcula del historial cuál toca: %s", async (_label, extra, expected) => {
        application(extra);
        expect(await write()).toMatchObject({ ok: true });
        expect(prompt()).toContain(expected);
    });

    it.each([
        ["la empresa respondió", { events: [event("REPLY", 3)] }],
        ["ya se mandaron dos", { appliedAt: ago(20), events: [event("FOLLOW_UP", 12), event("FOLLOW_UP", 8)] }],
        ["está fría", { appliedAt: ago(40) }],
        ["todavía no toca", { appliedAt: ago(2) }],
        ["la rechazaron", { status: "REJECTED" }],
        ["no se envió", { status: "READY", appliedAt: null }],
    ])("si %s no hay borrador, y no se gasta un pedido ni un intento", async (_label, extra) => {
        application(extra);
        expect(await write()).toMatchObject({ ok: false, code: "NOT_DUE" });
        expect(postToMcp).not.toHaveBeenCalled();
        expect(isRateLimitedShared).not.toHaveBeenCalled();
        expect(db.usageLog.create).not.toHaveBeenCalled();
    });

    it("una postulación que no es del perfil no existe", async () => {
        db.jobApplication.findFirst.mockResolvedValue(null);
        expect(await write()).toMatchObject({ ok: false, code: "NOT_FOUND" });
        expect(postToMcp).not.toHaveBeenCalled();
    });

    it("le pasa la nota del último seguimiento", async () => {
        application({ appliedAt: ago(20), status: "INTERVIEW", events: [event("FOLLOW_UP", 8, { note: "la última" }), event("FOLLOW_UP", 15, { note: "la vieja" }), event("STATUS", 12, { status: "INTERVIEW" })] });
        await write();
        expect(prompt()).toContain("###NOTA###\nla última\n###NOTA###");
        expect(prompt()).not.toContain("la vieja");
    });

    it("usa la versión del CV con la que se postuló, si hay", async () => {
        application({ cvVariant: { text: "CV para React" } });
        await write();
        expect(prompt()).toContain("CV para React");
        expect(db.cV.findFirst).not.toHaveBeenCalled();
    });

    it("sin la fecha de envío guardada vale la de carga", async () => {
        application({ appliedAt: null, date: new Date("2026-12-14T15:00:00.000Z") });
        expect((await write()).ok).toBe(true);
        expect(prompt()).toContain("14 de diciembre");
    });

    it("la fecha de envío va en la zona del usuario; con una zona inválida, en la de Buenos Aires", async () => {
        application({ appliedAt: new Date("2026-12-16T01:30:00.000Z") });
        await writeFollowUpDraft("profile-1", "app-1", "Europe/Madrid");
        expect(prompt()).toContain("16 de diciembre");
        for (const invalid of ["No/Existe", "x".repeat(5_000), undefined, { a: 1 }]) {
            postToMcp.mockClear();
            await writeFollowUpDraft("profile-1", "app-1", invalid);
            expect(prompt()).toContain("15 de diciembre");
        }
    });

    it("nombrar el puesto no es decir que uno sabe la tecnología del título", async () => {
        expect(await write()).toMatchObject({ ok: true, data: { warnings: [] } });
        expect(prompt()).toContain("La oferta pide Go, React y el CV no los menciona");
    });

    it.each([
        ["React Native (Remoto)", "Trabajé con React Native en KeyWords."],
        ["React Developer", "Trabajé tres años como React Developer."],
    ])("avisa si dice que uno trabajó con la tecnología del título: %s", async (jobTitle, sentence) => {
        application({ jobTitle });
        postToMcp.mockResolvedValue(answer(message(sentence).replace("React Developer", jobTitle.replace(" (Remoto)", ""))));
        expect(await write()).toMatchObject({ ok: true, data: { warnings: ["Nombra tecnologías que no están en tu CV: React."] } });
    });

    it("una respuesta cortada es inválida: se puede reintentar", async () => {
        postToMcp.mockRejectedValue(new ProviderTruncatedError("groq"));
        expect(await write()).toMatchObject({ ok: false, code: "AI_INVALID" });
        expect(postToMcp).toHaveBeenCalledWith(expect.any(String), { rejectTruncated: true });
        // Un proveedor respondió: ocupa el lugar, como cualquier respuesta que no sirve
        expect(db.usageLog.delete).not.toHaveBeenCalled();
    });

    it("si el segundo intento viene cortado queda el primero", async () => {
        postToMcp.mockResolvedValueOnce(answer(CLAIMS_GO)).mockRejectedValueOnce(new ProviderTruncatedError("groq"));
        expect(await write()).toMatchObject({ ok: true, data: { body: CLAIMS_GO } });
    });

    it("si repite la nota privada lo pide de nuevo, y si insiste avisa", async () => {
        const note = "Ana dijo que pagan poco y tarde";
        application({ appliedAt: ago(16), events: [event("FOLLOW_UP", 8, { note })] });
        const leak = message(`${note}.`).replace("15 de diciembre", "8 de diciembre");
        postToMcp.mockResolvedValue(answer(leak));
        expect(await write()).toMatchObject({ ok: true, data: { warnings: ["Repite tu nota privada."] } });
        expect(prompt(1)).toContain("Repetía la NOTA");
    });

    it("con problemas lo pide una vez más y se queda con el que salió mejor", async () => {
        postToMcp.mockResolvedValueOnce(answer(CLAIMS_GO)).mockResolvedValueOnce(answer(CLEAN));
        expect(await write()).toMatchObject({ ok: true, data: { body: CLEAN, warnings: [] } });
        expect(postToMcp).toHaveBeenCalledTimes(2);
        expect(prompt(1)).toContain("Nombraba tecnologías que no están en el CV (Go)");
        // Los dos pedidos son un solo lugar del tope
        expect(db.usageLog.create).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["sigue igual", () => postToMcp.mockResolvedValue(answer(CLAIMS_GO))],
        ["sale peor", () => postToMcp.mockResolvedValueOnce(answer(CLAIMS_GO)).mockResolvedValueOnce(answer("Hi team, I applied for the role and I would like to know if it is still open."))],
        ["falla", () => postToMcp.mockResolvedValueOnce(answer(CLAIMS_GO)).mockRejectedValueOnce(new Error("timeout"))],
        ["no trae un mensaje", () => postToMcp.mockResolvedValueOnce(answer(CLAIMS_GO)).mockResolvedValueOnce({ text: "", providerId: "groq" })],
    ])("si el segundo intento %s devuelve el primero, con sus avisos", async (_label, setUp) => {
        setUp();
        expect(await write()).toMatchObject({ ok: true, data: { body: CLAIMS_GO, warnings: ["Nombra tecnologías que no están en tu CV: Go."] } });
        expect(postToMcp).toHaveBeenCalledTimes(2);
    });

    it("no manda los avisos que la pantalla recalcula", async () => {
        postToMcp.mockResolvedValue(answer(CLEAN.replace("equipo de Acme", "[Nombre]")));
        expect(await write()).toMatchObject({ ok: true, data: { warnings: [] } });
    });

    it("sin CV lo dice, sin gastar un intento ni llamar a la IA", async () => {
        db.cV.findFirst.mockResolvedValue(null);
        expect(await write()).toMatchObject({ ok: false, code: "NO_CV" });
        expect(postToMcp).not.toHaveBeenCalled();
        expect(isRateLimitedShared).not.toHaveBeenCalled();
        expect(db.usageLog.create).not.toHaveBeenCalled();
    });

    it("si la IA no responde se puede reintentar y no gasta el tope", async () => {
        postToMcp.mockRejectedValue(new Error("caída"));
        expect(await write()).toMatchObject({ ok: false, code: "AI_SERVICE_UNAVAILABLE" });
        expect(db.usageLog.delete).toHaveBeenCalledWith({ where: { id: "use-1" } });
    });

    it("si respondió algo que no es un mensaje, cuenta para el tope", async () => {
        postToMcp.mockResolvedValue({ text: "No puedo.", providerId: "groq" });
        expect(await write()).toMatchObject({ ok: false, code: "AI_INVALID" });
        expect(db.usageLog.delete).not.toHaveBeenCalled();
    });

    it("cuenta en el mismo tope diario que las cartas", async () => {
        db.usageLog.count.mockResolvedValue(61);
        expect(await write()).toMatchObject({ ok: false, code: "LIMIT_REACHED", message: expect.stringContaining("60 textos") });
        expect(db.usageLog.create).toHaveBeenCalledWith({ data: { userId: "user-1", action: "GENERATE_COVER_LETTER" }, select: { id: true } });
        expect(postToMcp).not.toHaveBeenCalled();
    });

    it("si el diccionario no responde, el borrador sale igual", async () => {
        detectKeywords.mockRejectedValue(new Error("db down"));
        expect(await write()).toMatchObject({ ok: true, data: { warnings: [] } });
    });
});

describe("con la fecha de la entrevista cargada", () => {
    const interviewed = (startsAt: Date) =>
        application({ status: "INTERVIEW", events: [event("STATUS", 5, { status: "INTERVIEW" })], interviews: [{ startsAt, createdAt: NOW }] });

    it("antes de que sea no hay nada para agradecer, y no gasta un pedido", async () => {
        interviewed(new Date(NOW.getTime() + DAY_MS));
        expect(await write()).toMatchObject({ ok: false, code: "NOT_DUE" });
        expect(postToMcp).not.toHaveBeenCalled();
    });

    it("al día siguiente escribe el agradecimiento", async () => {
        interviewed(ago(1));
        expect(await write()).toMatchObject({ ok: true, data: { kind: "THANKS" } });
        expect(db.jobApplication.findFirst.mock.calls[0][0].select.interviews).toEqual({ select: { startsAt: true, createdAt: true } });
    });
});
