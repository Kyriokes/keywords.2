import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import type { JobApplication } from "@/store/applicationStore";
import { LIMITS } from "@/lib/validation";
import { backupToBytes, buildBackupWorkbook, importFromExcel, type BackupCv } from "./excel";

const application = (changes: Partial<JobApplication> = {}): JobApplication => ({
    id: "app-1",
    date: "2025-03-04",
    jobTitle: "Desarrollador Backend",
    jobDescription: "Buscamos alguien con Node y PostgreSQL.",
    link: "https://empresa.example/oferta/1",
    detectedWords: ["Node.js", "PostgreSQL"],
    status: "APPLIED",
    ...changes,
});

const cv = (changes: Partial<BackupCv> = {}): BackupCv => ({
    name: "cv-es.pdf",
    text: "Desarrollador con experiencia en Node.",
    keywords: ["node.js"],
    isPrimary: true,
    ...changes,
});

/** Texto largo que no se repite: si los tramos volvieran en otro orden o faltara uno, no coincide. */
const longText = (length: number) =>
    Array.from({ length: Math.ceil(length / 10) }, (_, index) => String(index).padStart(9, "0") + "\n").join("").slice(0, length);

const toFile = (workbook: XLSX.WorkBook) =>
    new File([XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer], "respaldo.xlsx");

/** Lo que pasa al descargar el archivo y volver a cargarlo. */
const roundTrip = (applications: JobApplication[], cvs: BackupCv[]) =>
    importFromExcel(new File([backupToBytes(applications, cvs)], "respaldo.xlsx"));

describe("respaldo en Excel", () => {
    it("exporta textos más largos que una celda y al importar vuelven enteros", async () => {
        const jobDescription = longText(LIMITS.jobDescription);
        const text = longText(LIMITS.cvText);

        const backup = await roundTrip([application({ jobDescription })], [cv({ text })]);

        expect(backup.applications[0].jobDescription).toBe(jobDescription);
        expect(backup.cvs[0].text).toBe(text);
    });

    it("una sin respuesta vuelve igual, y también si el archivo lo dice en castellano", async () => {
        const backup = await roundTrip([application({ status: "NO_RESPONSE" }), application({ status: "Sin respuesta" as never })], []);

        expect(backup.applications.map((app) => app.status)).toEqual(["NO_RESPONSE", "NO_RESPONSE"]);
    });

    it("no separa las dos mitades de un emoji al partir un texto entre celdas", async () => {
        // El emoji cae justo en el límite de 32.767 caracteres de la primera celda
        const jobDescription = `${"a".repeat(32_766)}😀${"b".repeat(100)}`;

        const backup = await roundTrip([application({ jobDescription })], []);

        expect(backup.applications[0].jobDescription).toBe(jobDescription);
    });

    it("conserva saltos de línea, espacios y símbolos de un texto", async () => {
        // "&amp;" y "&lt;" escritos tal cual (HTML pegado) volvían como "&" y "<"
        const jobDescription = "  Requisitos:\n\t- C++ & C#\n- <b>React</b> \"senior\"\n- I+D (R&amp;D) &lt;3 &#65;\n\n=SUMA(1;2)  ";

        const backup = await roundTrip([application({ jobDescription })], []);

        expect(backup.applications[0].jobDescription).toBe(jobDescription);
    });

    it("no convierte en otra letra un texto que parece un código de Excel (_x0041_)", async () => {
        // Excel lee "_x0041_" como la letra A: sin escaparlo, el texto volvía cambiado sin avisar
        const short = "Campo Nombre_x0020_Completo, _x005F_, _X0043_ y _x0041_x0042_";
        // Muchos códigos seguidos, para que alguno caiga en el corte entre dos celdas
        const long = "_x0041_x0042__x005F_".repeat(4_000);

        const backup = await roundTrip([application({ jobTitle: short, jobDescription: long, notes: short })], [cv({ text: long })]);

        expect(backup.applications[0].jobTitle).toBe(short);
        expect(backup.applications[0].jobDescription).toBe(long);
        expect(backup.cvs[0].text).toBe(long);
    });

    it("guarda las columnas de la postulación y trae de vuelta las que se pueden restaurar", async () => {
        const original = application({
            company: "Empresa SA",
            applyUrl: "https://boards.greenhouse.io/empresa/jobs/1",
            applyMode: "EXTERNAL_FORM",
            positionId: "Backend",
            status: "APPROVED",
            source: "greenhouse",
            score: 80,
            notes: "Remoto, 3 años",
            role: "Backend Developer",
            seniority: "SENIOR",
            provider: "groq",
        });
        const workbook = buildBackupWorkbook([original, application({ id: "app-2", link: undefined, status: "SKIPPED", skipReason: "SALARY", skipDetail: "Paga poco" })], []);

        const [row, skipped] = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets["Job Applications"]);
        expect(row).toMatchObject({
            Company: "Empresa SA",
            "Apply URL": "https://boards.greenhouse.io/empresa/jobs/1",
            "Apply Mode": "EXTERNAL_FORM",
            Position: "Backend",
            Source: "greenhouse",
            Match: 80,
            Notes: "Remoto, 3 años",
            Role: "Backend Developer",
            Seniority: "SENIOR",
            Provider: "groq",
        });
        expect(skipped).toMatchObject({ "Skip Reason": "SALARY", "Skip Detail": "Paga poco" });

        const backup = await importFromExcel(toFile(workbook));
        expect(backup.applications[0]).toMatchObject({
            date: "2025-03-04",
            jobTitle: "Desarrollador Backend",
            link: "https://empresa.example/oferta/1",
            detectedWords: ["Node.js", "PostgreSQL"],
            // Vuelve a la cola, pero la aprobación de cuando se hizo el respaldo no vale: se pide de nuevo
            status: "READY",
            company: "Empresa SA",
            applyUrl: "https://boards.greenhouse.io/empresa/jobs/1",
            positionId: "Backend",
        });
        expect(backup.applications[0].leftQueue).toBe(false);
        expect(backup.applications[0].needsApproval).toBe(true);
    });

    it("las keywords de una postulación vuelven enteras aunque tengan comas", async () => {
        const backup = await roundTrip(
            [application({ detectedWords: ["React", "C, C++"] }), application({ id: "app-2", link: undefined, detectedWords: ["C, C++"] })],
            []
        );

        expect(backup.applications.map((app) => app.detectedWords)).toEqual([["React", "C, C++"], ["C, C++"]]);
    });

    it("trae todos los CV, con su nombre y el activo primero", async () => {
        const backup = await roundTrip(
            [],
            [
                cv({ name: "cv-en.pdf", text: "Backend developer", keywords: ["node.js", "aws"], isPrimary: false, language: "en" }),
                cv({ name: "cv-es.pdf", text: "Desarrollador backend", keywords: ["node.js"], isPrimary: true }),
                cv({ name: "viejo.docx", text: "", keywords: ["php", "c++, java"], isPrimary: false }),
            ]
        );

        expect(backup.cvs).toEqual([
            { name: "cv-es.pdf", text: "Desarrollador backend", keywords: ["node.js"], isPrimary: true },
            { name: "cv-en.pdf", text: "Backend developer", keywords: ["node.js", "aws"], isPrimary: false },
            { name: "viejo.docx", text: "", keywords: ["php", "c++, java"], isPrimary: false },
        ]);
    });

    it("guarda el idioma y el archivo de cada CV, y la lista de keywords aunque no entre en una celda", async () => {
        const keywords = Array.from({ length: LIMITS.cvKeywords }, (_, index) => `keyword larga número ${index}`.padEnd(LIMITS.keywordLength, "x"));
        const workbook = buildBackupWorkbook([], [cv({ keywords, language: "es", fileUrl: "https://sitio.example/cv.pdf", filePath: "C:\\cv\\cv.pdf" })]);

        expect(XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets["CVs"])[0]).toMatchObject({
            Language: "es",
            "File URL": "https://sitio.example/cv.pdf",
            "File Path": "C:\\cv\\cv.pdf",
        });
        expect((await importFromExcel(toFile(workbook))).cvs[0].keywords).toEqual(keywords);
        // El ancho de cada columna sigue a su título aunque las keywords ocupen varias celdas
        const titles = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets["CVs"], { header: 1 })[0];
        expect(titles.slice(5)).toEqual(["Keywords", "Keywords (2)", "Keywords (3)", "Keywords (4)", "Keywords (5)", "Text"]);
        expect(workbook.Sheets["CVs"]["!cols"]?.map((column) => column.wch)).toEqual([30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 100]);
    });

    it("una oferta de la cola vuelve a la cola solo si el archivo dice que la completa el agente y trae un link", async () => {
        const queued = (id: string, changes: Partial<JobApplication>) => application({ id, link: `https://empresa.example/${id}`, ...changes });

        const backup = await roundTrip(
            [
                queued("lista", { status: "READY", applyMode: "EXTERNAL_FORM" }),
                queued("aprobada", { status: "APPROVED", applyMode: "EXTERNAL_FORM", link: undefined, applyUrl: "https://jobs.lever.co/empresa/1" }),
                queued("trabada", { status: "NEEDS_USER", applyMode: "EXTERNAL_FORM" }),
                queued("manual", { status: "APPROVED", applyMode: "EASY_APPLY_MANUAL" }),
                queued("sin-modo", { status: "READY" }),
                queued("sin-link", { status: "APPROVED", applyMode: "EXTERNAL_FORM", link: undefined }),
                queued("enviada", { status: "APPLIED" }),
            ],
            []
        );

        // La aprobada vuelve pendiente de aprobación: el agente no la toma hasta que el usuario la apruebe otra vez
        expect(backup.applications.map((app) => app.status)).toEqual(["READY", "READY", "NEEDS_USER", "SAVED", "SAVED", "SAVED", "APPLIED"]);
        expect(backup.applications.map((app) => app.leftQueue)).toEqual([false, false, false, true, true, true, false]);
        expect(backup.applications.map((app) => app.needsApproval)).toEqual([false, true, false, false, false, false, false]);
    });

    it("lee un respaldo del formato anterior: un solo CV sin nombre y la cola como guardada", async () => {
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.json_to_sheet([
                { Id: "a", Date: "2024-05-06", Link: "https://empresa.example/a", "Job Title": "QA", "Job Description": "Testing", Status: "Enviada", "Detected Words": "Selenium, Jest" },
                { Id: "b", Date: "2024-05-07", "Job Title": 2024, "Job Description": "", Status: "APPROVED", "Detected Words": "" },
            ]),
            "Job Applications"
        );
        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.json_to_sheet([
                { words: "selenium", "raw text": "Tester con experiencia" },
                { words: "jest", "raw text": "" },
            ]),
            "CV"
        );

        const backup = await importFromExcel(toFile(workbook));

        expect(backup.applications).toMatchObject([
            { date: "2024-05-06", jobTitle: "QA", jobDescription: "Testing", link: "https://empresa.example/a", status: "APPLIED", detectedWords: ["Selenium", "Jest"] },
            { date: "2024-05-07", jobTitle: "2024", status: "SAVED", detectedWords: [], leftQueue: true },
        ]);
        expect(backup.cvs).toEqual([{ name: undefined, text: "Tester con experiencia", keywords: ["selenium", "jest"], isPrimary: true }]);
    });

    it("un archivo que declara una hoja enorme se lee por las celdas que tiene, sin colgarse", async () => {
        // Archivo armado a mano (la librería tampoco termina de escribirlo): cada hoja dice ocupar 16.384 columnas
        // por 20.000 filas, y la de postulaciones tiene una celda suelta en la última
        const zip = XLSX.CFB.read(Buffer.from(backupToBytes([application()], [cv()])), { type: "buffer" });
        for (const path of ["xl/worksheets/sheet1.xml", "xl/worksheets/sheet3.xml"]) {
            const entry = zip.FileIndex[zip.FullPaths.findIndex((full: string) => full.endsWith(`/${path}`))];
            if (!entry?.content) throw new Error(`Falta ${path}`);
            let xml = Buffer.from(entry.content as Uint8Array).toString("utf8").replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1:XFD20000"/>');
            if (path.endsWith("sheet1.xml")) xml = xml.replace("</sheetData>", '<row r="20000"><c r="XFD20000" t="inlineStr"><is><t>lejos</t></is></c></row></sheetData>');
            entry.content = Buffer.from(xml, "utf8");
        }
        const hostile = new File([new Uint8Array(XLSX.CFB.write(zip, { fileType: "zip", type: "buffer" }) as Buffer)], "respaldo.xlsx");
        expect(XLSX.read(await hostile.arrayBuffer()).Sheets["Job Applications"]["!ref"]).toBe("A1:XFD20000");

        const start = performance.now();
        const backup = await importFromExcel(hostile);

        expect(performance.now() - start).toBeLessThan(3_000);
        expect(backup.applications).toHaveLength(1);
        expect(backup.applications[0]).toMatchObject({ jobTitle: "Desarrollador Backend", status: "APPLIED", detectedWords: ["Node.js", "PostgreSQL"] });
        expect(backup.cvs).toEqual([{ name: "cv-es.pdf", text: "Desarrollador con experiencia en Node.", keywords: ["node.js"], isPrimary: true }]);
    }, 20_000);

    it("un archivo sin hojas conocidas no trae nada", async () => {
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([{ a: 1 }]), "Otra");

        expect(await importFromExcel(toFile(workbook))).toEqual({ applications: [], cvs: [] });
    });
});
