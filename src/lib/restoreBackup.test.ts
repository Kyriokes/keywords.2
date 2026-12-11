import { describe, expect, it, vi } from "vitest";
import type { ImportedApplication, ImportedBackup, ImportedCv } from "./excel";
import { describeRestore, restoreBackup, type RestoreTarget } from "./restoreBackup";

const application = (changes: Partial<ImportedApplication> = {}): ImportedApplication => ({
    id: "app-1",
    date: "2025-03-04",
    jobTitle: "Desarrollador Backend",
    jobDescription: "Node y PostgreSQL",
    link: "https://empresa.example/oferta/1",
    detectedWords: ["Node.js"],
    status: "APPLIED",
    leftQueue: false,
    ...changes,
});

const cv = (changes: Partial<ImportedCv> = {}): ImportedCv => ({ name: "cv-es.pdf", text: "Desarrollador", keywords: ["node.js"], isPrimary: true, ...changes });

function target(existingCvTexts: string[] = []) {
    const calls: string[] = [];
    const fake = {
        existingCvTexts,
        addCv: vi.fn(async (data: { name: string }) => {
            calls.push(`cv:${data.name}`);
        }),
        addApplication: vi.fn(async (data: { jobTitle: string }) => {
            calls.push(`app:${data.jobTitle}`);
        }),
    } satisfies RestoreTarget;
    return { fake, calls };
}

const TODAY = new Date("2025-06-01T12:00:00Z");

describe("restoreBackup", () => {
    it("carga primero los CV (el activo antes) y después las postulaciones, para que el match se calcule con el CV", async () => {
        const backup: ImportedBackup = {
            applications: [application({ jobTitle: "Backend" })],
            cvs: [cv({ name: "activo.pdf" }), cv({ name: "otro.pdf", text: "Developer", isPrimary: false })],
        };
        const { fake, calls } = target();

        const summary = await restoreBackup(backup, fake, TODAY);

        expect(calls).toEqual(["cv:activo.pdf", "cv:otro.pdf", "app:Backend"]);
        expect(fake.addCv).toHaveBeenCalledWith({ name: "activo.pdf", text: "Desarrollador", keywords: ["node.js"] });
        expect(summary).toMatchObject({ applications: 1, cvs: 2, skippedApplications: 0, repeatedCvs: 0, failedCvs: 0 });
    });

    it("manda de cada postulación lo que el usuario puede restaurar, y nada de lo que decide el sistema", async () => {
        const backup: ImportedBackup = {
            applications: [
                application({
                    company: "Empresa SA",
                    applyUrl: "https://jobs.lever.co/empresa/1",
                    positionId: "Backend",
                    status: "APPROVED",
                    // Aunque vinieran en el archivo, estos no se mandan
                    applyMode: "EXTERNAL_FORM",
                    provider: "groq",
                    score: 99,
                    notes: "nota",
                    source: "lever",
                }),
            ],
            cvs: [],
        };
        const { fake } = target();

        await restoreBackup(backup, fake, TODAY);

        expect(fake.addApplication).toHaveBeenCalledWith({
            jobTitle: "Desarrollador Backend",
            jobDescription: "Node y PostgreSQL",
            link: "https://empresa.example/oferta/1",
            detectedWords: ["Node.js"],
            positionId: "Backend",
            date: "2025-03-04",
            status: "APPROVED",
            company: "Empresa SA",
            applyUrl: "https://jobs.lever.co/empresa/1",
        });
    });

    it("no duplica un CV que el perfil ya tiene, ni uno repetido dentro del archivo", async () => {
        const backup: ImportedBackup = {
            applications: [],
            // El primero ya está en el perfil, con los saltos de línea de Windows que el archivo no conserva
            cvs: [cv({ text: "Ya\ncargado" }), cv({ name: "nuevo.pdf", text: "Nuevo" }), cv({ name: "copia.pdf", text: "Nuevo" })],
        };
        const { fake, calls } = target(["Ya\r\ncargado"]);

        const summary = await restoreBackup(backup, fake, TODAY);

        expect(calls).toEqual(["cv:nuevo.pdf"]);
        expect(summary).toMatchObject({ cvs: 1, repeatedCvs: 2 });
    });

    it("un CV de un respaldo viejo entra con un nombre que dice que es importado", async () => {
        const { fake } = target();

        await restoreBackup({ applications: [], cvs: [cv({ name: undefined, text: "" })] }, fake, TODAY);

        expect(fake.addCv.mock.calls[0][0].name).toMatch(/^Importado \(.+\)$/);
    });

    it("cuenta lo que no entró y sigue con el resto", async () => {
        const backup: ImportedBackup = {
            applications: [
                application({ jobTitle: "Repetida" }),
                application({ jobTitle: "Nueva", status: "SAVED", leftQueue: true }),
                application({ jobTitle: "Aprobada", status: "READY", needsApproval: true }),
            ],
            cvs: [cv({ name: "falla.pdf" }), cv({ name: "entra.pdf", text: "Otro" })],
        };
        const { fake } = target();
        fake.addCv.mockRejectedValueOnce(new Error("Alcanzaste el máximo de 20 CVs."));
        fake.addApplication.mockRejectedValueOnce(new Error("Esta oferta ya existe (link duplicado)."));

        const summary = await restoreBackup(backup, fake, TODAY);

        expect(summary).toEqual({
            applications: 2,
            skippedApplications: 1,
            movedToSaved: 1,
            backToApproval: 1,
            cvs: 1,
            repeatedCvs: 0,
            failedCvs: 1,
            cvError: "Alcanzaste el máximo de 20 CVs.",
        });
    });
});

describe("describeRestore", () => {
    const summary = { applications: 0, skippedApplications: 0, movedToSaved: 0, backToApproval: 0, cvs: 0, repeatedCvs: 0, failedCvs: 0 };

    it("resume lo que entró", () => {
        expect(describeRestore({ ...summary, applications: 12, cvs: 2 })).toBe("Datos cargados: 12 postulaciones y 2 CV.");
        expect(describeRestore({ ...summary, applications: 1 })).toBe("Datos cargados: 1 postulación y 0 CV.");
    });

    it("avisa de todo lo que no volvió igual", () => {
        const message = describeRestore({ applications: 3, skippedApplications: 2, movedToSaved: 1, backToApproval: 2, cvs: 1, repeatedCvs: 1, failedCvs: 1 });

        expect(message).toContain("Se omitieron 2 postulaciones (duplicadas o inválidas).");
        expect(message).toContain("1 oferta que estaba en la cola volvió como guardada");
        expect(message).toContain("2 ofertas aprobadas volvieron a la cola pendientes de aprobación");
        expect(message).toContain("1 CV ya estaba cargado.");
        expect(message).toContain("1 CV no se pudo cargar.");
    });
});
