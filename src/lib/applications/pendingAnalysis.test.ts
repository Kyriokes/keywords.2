import { describe, expect, it } from "vitest";
import type { PendingApplication } from "@/store/applicationStore";
import type { AiResponse } from "@/lib/ia/types";
import { analysisFields, pendingAfterRetry } from "./pendingAnalysis";

const analysis = (changes: Partial<AiResponse> = {}): AiResponse => ({
    puesto: "Backend Developer Sr",
    rol: "Backend Developer",
    seniority: "SENIOR",
    provider: "groq",
    palabrasClave: [
        { nombre: "Node.js", cantidad: 2, verificada: true },
        { nombre: "Kafka Streams", cantidad: 1, verificada: false },
        { nombre: "PostgreSQL", cantidad: 1 },
    ],
    ...changes,
});

describe("analysisFields", () => {
    it("toma del análisis el puesto, el rol, el nivel, las keywords y cuáles no están en el diccionario", () => {
        expect(analysisFields(analysis())).toEqual({
            jobTitle: "Backend Developer Sr",
            role: "Backend Developer",
            seniority: "SENIOR",
            detectedWords: ["Node.js", "Kafka Streams", "PostgreSQL"],
            unverifiedWords: ["Kafka Streams"],
            provider: "groq",
        });
    });

    it("sin puesto ni proveedor usa los valores genéricos", () => {
        expect(analysisFields(analysis({ puesto: "", provider: undefined, rol: undefined, seniority: undefined }))).toMatchObject({
            jobTitle: "Oferta Laboral",
            provider: "unknown",
            role: undefined,
            seniority: undefined,
        });
    });
});

describe("pendingAfterRetry", () => {
    const pending: PendingApplication = {
        data: {
            // La primera IA tomó el nombre de la empresa como puesto
            jobTitle: "Empresa SA",
            role: undefined,
            seniority: "JUNIOR",
            jobDescription: "Buscamos backend senior con Node",
            detectedWords: ["Node.js", "React"],
            link: "https://empresa.example/oferta/1",
            company: "Empresa SA",
            applyUrl: "https://jobs.lever.co/empresa/1",
            positionId: undefined,
        },
        unverifiedWords: ["React"],
        providerUsed: "gemini",
        excludedProviders: ["mistral"],
        status: "APPROVED",
    };

    it("reemplaza todo lo que dijo la primera IA: puesto, rol, nivel y keywords", () => {
        const next = pendingAfterRetry(pending, analysis());

        expect(next.data).toMatchObject({
            jobTitle: "Backend Developer Sr",
            role: "Backend Developer",
            seniority: "SENIOR",
            detectedWords: ["Node.js", "Kafka Streams", "PostgreSQL"],
        });
        expect(next.unverifiedWords).toEqual(["Kafka Streams"]);
        expect(next.providerUsed).toBe("groq");
    });

    it("si la segunda IA no clasifica el puesto, no queda el rol ni el nivel de la primera", () => {
        const next = pendingAfterRetry({ ...pending, data: { ...pending.data, role: "Frontend Developer" } }, analysis({ rol: undefined, seniority: undefined }));

        expect(next.data.role).toBeUndefined();
        expect(next.data.seniority).toBeUndefined();
    });

    it("conserva lo que cargó el usuario y con qué estado se guarda", () => {
        const next = pendingAfterRetry(pending, analysis());

        expect(next.data).toMatchObject({
            jobDescription: "Buscamos backend senior con Node",
            link: "https://empresa.example/oferta/1",
            company: "Empresa SA",
            applyUrl: "https://jobs.lever.co/empresa/1",
        });
        expect(next.status).toBe("APPROVED");
    });

    it("la IA descartada no se vuelve a usar en el próximo reintento", () => {
        expect(pendingAfterRetry(pending, analysis()).excludedProviders).toEqual(["mistral", "gemini"]);
    });
});
