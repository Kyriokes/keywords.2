import { describe, expect, it } from "vitest";
import {
    answerTemplateSchema,
    contactSchema,
    createApplicationSchema,
    cvFileSchema,
    firstIssueMessage,
    httpsLink,
    interviewSchema,
    jobSearchSettingsSchema,
    mediaAssetSchema,
    parseApplicationDate,
    parseApplicationStatus,
    preferenceSchema,
    sanitizeKeywords,
    sanitizeTerms,
    templateQuestionKey,
    uploadCvSchema,
} from "./validation";

const NOW = new Date("2026-10-13T15:00:00.000Z");

describe("parseApplicationDate", () => {
    it("acepta una fecha pasada en formato AAAA-MM-DD", () => {
        expect(parseApplicationDate("2026-03-09", NOW)?.toISOString().slice(0, 10)).toBe("2026-03-09");
    });

    it("acepta la fecha de hoy aunque el servidor todavía esté en el día anterior", () => {
        expect(parseApplicationDate("2026-10-14", NOW)).toBeInstanceOf(Date);
    });

    it("descarta lo que no es una fecha real, pasada y razonable", () => {
        const invalid = [undefined, null, 45000, "", "ayer", "09/03/2026", "2026-02-31", "2026-13-01", "1999-12-31", "2027-01-01"];
        for (const value of invalid) {
            expect(parseApplicationDate(value, NOW), String(value)).toBeUndefined();
        }
    });
});

describe("parseApplicationStatus", () => {
    it("conserva los estados conocidos y descarta el resto", () => {
        expect(parseApplicationStatus("INTERVIEW")).toBe("INTERVIEW");
        expect(parseApplicationStatus("entrevista")).toBeUndefined();
        expect(parseApplicationStatus(undefined)).toBeUndefined();
    });
});

describe("createApplicationSchema", () => {
    const base = { jobTitle: "Frontend Developer", jobDescription: "", detectedWords: [] };

    it("deja fecha y estado sin definir cuando no vienen, para que la base ponga los suyos", () => {
        const parsed = createApplicationSchema.parse(base);
        expect(parsed.date).toBeUndefined();
        expect(parsed.status).toBeUndefined();
    });

    it("conserva la fecha y el estado de una postulación importada", () => {
        const parsed = createApplicationSchema.parse({ ...base, date: "2025-11-20", status: "REJECTED" });
        expect(parsed.date?.toISOString().slice(0, 10)).toBe("2025-11-20");
        expect(parsed.status).toBe("REJECTED");
    });

    it("no rechaza la postulación por una fecha o un estado inválidos: los ignora", () => {
        const parsed = createApplicationSchema.parse({ ...base, date: "no es fecha", status: "CONTRATADO" });
        expect(parsed.date).toBeUndefined();
        expect(parsed.status).toBeUndefined();
    });

    it("saca los caracteres nulos, que PostgreSQL no puede guardar", () => {
        const parsed = createApplicationSchema.parse({ ...base, jobTitle: "Front\u0000end", jobDescription: "React\u0000 y Node", notes: "a\u0000b" });
        expect(parsed.jobTitle).toBe("Frontend");
        expect(parsed.jobDescription).toBe("React y Node");
        expect(parsed.notes).toBe("ab");
    });
});

describe("uploadCvSchema", () => {
    it("saca los caracteres nulos que deja la lectura de algunos PDF", () => {
        const parsed = uploadCvSchema.parse({ name: "CV\u0000", text: "Sergio\u0000 Ferrari", keywords: [] });
        expect(parsed.name).toBe("CV");
        expect(parsed.text).toBe("Sergio Ferrari");
    });
});

describe("campos de postulación asistida", () => {
    const base = { jobTitle: "Frontend Developer", jobDescription: "", detectedWords: [] };

    it("acepta los estados de la cola", () => {
        for (const status of ["READY", "APPROVED", "SKIPPED", "NEEDS_USER"]) {
            expect(parseApplicationStatus(status)).toBe(status);
        }
    });

    it("normaliza empresa y link del formulario, y deja afuera lo vacío", () => {
        const parsed = createApplicationSchema.parse({ ...base, company: "  Acme  ", applyUrl: "boards.greenhouse.io/acme/1", source: "" });
        expect(parsed.company).toBe("Acme");
        expect(parsed.applyUrl).toBe("https://boards.greenhouse.io/acme/1");
        expect(parsed.source).toBeUndefined();
    });

    it("rechaza un modo de envío desconocido o un link de formulario inválido", () => {
        expect(createApplicationSchema.safeParse({ ...base, applyMode: "AUTO" }).success).toBe(false);
        expect(createApplicationSchema.safeParse({ ...base, applyUrl: "javascript:alert(1)" }).success).toBe(false);
    });
});

describe("answerTemplateSchema", () => {
    it("limpia las etiquetas: minúsculas, sin repetidas ni vacías", () => {
        const parsed = answerTemplateSchema.parse({ question: "Pretensión", answer: "USD 4000", tags: ["Salary", "salary", " ", "USD"] });
        expect(parsed.tags).toEqual(["salary", "usd"]);
    });

    it("exige pregunta y respuesta", () => {
        expect(answerTemplateSchema.safeParse({ question: " ", answer: "x" }).success).toBe(false);
        expect(answerTemplateSchema.safeParse({ question: "x", answer: "" }).success).toBe(false);
    });

    it("las plantillas se copian tal cual salvo que se pida adaptarlas", () => {
        expect(answerTemplateSchema.parse({ question: "Sueldo", answer: "2500 USD" }).mode).toBe("VERBATIM");
        expect(answerTemplateSchema.parse({ question: "¿Por qué acá?", answer: "...", mode: "ADAPT" }).mode).toBe("ADAPT");
        expect(answerTemplateSchema.safeParse({ question: "x", answer: "y", mode: "LIBRE" }).success).toBe(false);
    });
});

describe("mediaAssetSchema", () => {
    it("solo acepta links http(s)", () => {
        expect(mediaAssetSchema.parse({ name: "Video", url: "youtu.be/abc" }).url).toBe("https://youtu.be/abc");
        expect(mediaAssetSchema.safeParse({ name: "Video", url: "javascript:alert(1)" }).success).toBe(false);
    });
});

describe("jobSearchSettingsSchema", () => {
    const base = { enabled: true, sources: ["remotive"], atsBoards: [], minScore: 40, maxPerRun: 40 };

    it("acepta las modalidades y la política de seniority", () => {
        const parsed = jobSearchSettingsSchema.parse({ ...base, workModes: ["REMOTE", "HYBRID", "REMOTE"], seniorityPolicy: "FLEXIBLE" });
        expect(parsed.workModes).toEqual(["REMOTE", "HYBRID"]);
        expect(parsed.seniorityPolicy).toBe("FLEXIBLE");
    });

    it("pide al menos una modalidad", () => {
        expect(jobSearchSettingsSchema.safeParse({ ...base, workModes: [], seniorityPolicy: "FLEXIBLE" }).success).toBe(false);
    });

    it("rechaza valores que no conoce", () => {
        expect(jobSearchSettingsSchema.safeParse({ ...base, workModes: ["MARTE"], seniorityPolicy: "FLEXIBLE" }).success).toBe(false);
        expect(jobSearchSettingsSchema.safeParse({ ...base, workModes: ["REMOTE"], seniorityPolicy: "TODO" }).success).toBe(false);
    });

    it("la empresa a seguir conserva sus mayúsculas y entra una sola vez, con la última escritura", () => {
        const boards = (atsBoards: string[]) =>
            jobSearchSettingsSchema.parse({ ...base, atsBoards, workModes: ["REMOTE"], seniorityPolicy: "ANY" }).atsBoards;

        expect(boards([" Ashby:DeepL ", ""])).toEqual(["ashby:DeepL"]);
        expect(boards(["ashby:DeepL", "ashby:DeepL"])).toEqual(["ashby:DeepL"]);
        // La corrección que se agrega al final gana sobre la que ya estaba guardada
        expect(boards(["ashby:deepl", "lever:acme", "ashby:DeepL"])).toEqual(["ashby:DeepL", "lever:acme"]);
    });

    it("permite hasta 60 ofertas nuevas por búsqueda", () => {
        expect(jobSearchSettingsSchema.safeParse({ ...base, maxPerRun: 60, workModes: ["REMOTE"], seniorityPolicy: "ANY" }).success).toBe(true);
        expect(jobSearchSettingsSchema.safeParse({ ...base, maxPerRun: 61, workModes: ["REMOTE"], seniorityPolicy: "ANY" }).success).toBe(false);
    });
});

describe("cvFileSchema", () => {
    it("acepta idioma, link público y ruta local del PDF", () => {
        expect(
            cvFileSchema.parse({
                language: "es",
                fileUrl: "portfoliosergiofb.vercel.app/CV_SERGIO_FERRARI_BRYCE.pdf",
                filePath: "  G:\\Portfolio-2\\public\\CV_SERGIO_FERRARI_BRYCE.pdf ",
            })
        ).toEqual({
            language: "es",
            fileUrl: "https://portfoliosergiofb.vercel.app/CV_SERGIO_FERRARI_BRYCE.pdf",
            filePath: "G:\\Portfolio-2\\public\\CV_SERGIO_FERRARI_BRYCE.pdf",
        });
    });

    it("deja vacío lo que no se completa", () => {
        expect(cvFileSchema.parse({ language: null, fileUrl: "", filePath: "  " })).toEqual({ language: null, fileUrl: null, filePath: null });
    });

    it("la ruta local tiene que ser un documento: .pdf, .doc o .docx, sin importar mayúsculas", () => {
        const withPath = (filePath: string) => cvFileSchema.safeParse({ language: "en", fileUrl: "", filePath });

        for (const filePath of ["/home/vos/cv.pdf", "C:\\Users\\vos\\CV.PDF", "~/Documentos/cv final.docx", "D:\\cv.Doc"]) {
            expect(withPath(filePath).success, filePath).toBe(true);
        }
        const rejected = ["C:\\Users\\vos\\.ssh\\id_ed25519", "/home/vos/.ssh/id_rsa", "/home/vos/.env", "cv.pdf.exe", "notas.txt", "cv.pdf/", ".pdf"];
        for (const filePath of rejected) {
            const result = withPath(filePath);
            expect(result.success, filePath).toBe(false);
            expect(result.error?.issues[0].message, filePath).toBe("La ruta tiene que ser la de un archivo .pdf, .doc o .docx.");
        }
    });

    it("rechaza idiomas desconocidos, links que no son web y rutas con saltos de línea", () => {
        expect(cvFileSchema.safeParse({ language: "fr", fileUrl: "", filePath: "" }).success).toBe(false);
        expect(cvFileSchema.safeParse({ language: "en", fileUrl: "javascript:alert(1)", filePath: "" }).success).toBe(false);
        expect(cvFileSchema.safeParse({ language: "en", fileUrl: "", filePath: "C:\\cv.pdf\nrm -rf" }).success).toBe(false);
    });
});

describe("preferenceSchema", () => {
    it("una frase que descarta tiene que tener al menos tres caracteres", () => {
        expect(preferenceSchema.safeParse({ kind: "AVOID_PHRASE", value: "sap" }).success).toBe(true);
        const short = preferenceSchema.safeParse({ kind: "AVOID_PHRASE", value: " go " });
        expect(short.success).toBe(false);
        expect(short.error?.issues[0].message).toBe("La frase tiene que tener al menos 3 caracteres: una más corta aparece adentro de otras palabras.");
        expect(preferenceSchema.safeParse({ kind: "AVOID_PHRASE", value: "..." }).success).toBe(false);
    });

    it("las tecnologías y las empresas pueden ser cortas", () => {
        expect(preferenceSchema.safeParse({ kind: "AVOID_TECH", value: "Go" }).success).toBe(true);
        expect(preferenceSchema.safeParse({ kind: "AVOID_COMPANY", value: "EY" }).success).toBe(true);
        expect(preferenceSchema.safeParse({ kind: "AVOID_TECH", value: " " }).success).toBe(false);
    });
});

describe("sanitizeTerms", () => {
    it("deja los términos sin emoji ni símbolos ajenos a un nombre técnico", () => {
        expect(sanitizeTerms(["Svelte 💩💩", "B U N 🖕🖕🖕", "React (Hooks)", "💩"], 10)).toEqual(["Svelte", "B U N", "React Hooks"]);
    });

    it("conserva la escritura de los nombres técnicos", () => {
        const terms = ["C#", "C++", ".NET", "Node.js", "CI/CD", "Inglés avanzado"];
        expect(sanitizeTerms(terms, 10)).toEqual(terms);
    });

    it("sigue sacando vacíos, repetidos, términos largos y lo que no es texto", () => {
        expect(sanitizeTerms([" React ", "react", "", 7, "x".repeat(81), "Go"], 10)).toEqual(["React", "Go"]);
        expect(sanitizeTerms(["a", "b", "c"], 2)).toEqual(["a", "b"]);
        expect(sanitizeTerms("React", 10)).toEqual([]);
    });

    it("dos términos que solo se distinguen por símbolos cuentan como uno", () => {
        expect(sanitizeTerms(["Svelte", "Svelte 💩"], 10)).toEqual(["Svelte"]);
    });
});

describe("sanitizeKeywords", () => {
    it("no cambia: minúsculas, sin vacíos ni repetidos, con los símbolos que traiga", () => {
        expect(sanitizeKeywords([" Sueldo $ ", "sueldo $", "C#", ""], 10)).toEqual(["sueldo $", "c#"]);
    });
});

describe("templateQuestionKey", () => {
    it("la misma pregunta con otra puntuación, acentos o espacios da la misma clave", () => {
        const key = templateQuestionKey("Pretensión salarial");
        for (const variant of [
            "Pretensión salarial?",
            "¿Pretensión salarial?",
            "Pretension salarial",
            "Pretensión  salarial",
            "Pretensión salarial:",
            "Pretensión salarial".normalize("NFD"),
            "  PRETENSIÓN SALARIAL *  ",
        ]) {
            expect(templateQuestionKey(variant), variant).toBe(key);
        }
    });

    it("preguntas distintas siguen siendo distintas", () => {
        expect(templateQuestionKey("Pretensión salarial")).not.toBe(templateQuestionKey("Expectativa salarial"));
        expect(templateQuestionKey("Años de experiencia en C")).not.toBe(templateQuestionKey("Años de experiencia en C++"));
    });
});

describe("httpsLink", () => {
    it.each(["http://zoom.us/j/1", "javascript:alert(1)", "zoom.us/j/1", "https://", "", `https://a.example/${"a".repeat(3_000)}`])("%s no es un link seguro", (link) => {
        expect(httpsLink(link)).toBeNull();
    });

    it("lo devuelve sin caracteres de control", () => {
        expect(httpsLink(" https://meet.google.com/abc\r\nX:1 ")).toBe("https://meet.google.com/abcX:1");
    });
});

describe("interviewSchema", () => {
    const input = { startsAt: "2027-01-12T18:00:00.000Z", timeZone: "America/New_York", round: 1, durationMinutes: 45, platform: " Meet ", meetingUrl: "https://meet.google.com/abc", notes: "" };
    const message = (extra: object) => {
        const parsed = interviewSchema.safeParse({ ...input, ...extra });
        return parsed.success ? null : firstIssueMessage(parsed.error);
    };

    it("deja la fecha como instante y los textos vacíos en null", () => {
        expect(interviewSchema.parse(input)).toEqual({ ...input, startsAt: new Date(input.startsAt), platform: "Meet", notes: null });
        expect(interviewSchema.parse({ ...input, durationMinutes: null, platform: null, meetingUrl: "  ", notes: undefined })).toMatchObject({ durationMinutes: null, platform: null, meetingUrl: null, notes: null });
    });

    it.each([null, undefined, "", "Argentina Standard Time", "Marte/Olimpo"])("sin una zona válida (%s) no se guarda: hay que elegirla", (timeZone) => {
        expect(message({ timeZone })).toBe("Elegí de qué zona horaria es la hora.");
    });

    it.each([null, "", "2027-01-12", "mañana", "2027-01-12T15:00"])("sin un instante (%s) pide el día y la hora", (startsAt) => {
        expect(message({ startsAt })).toBe("Elegí el día y la hora de la entrevista.");
    });

    it.each([
        [{ startsAt: "0207-01-12T18:00:00.000Z" }, "La fecha de la entrevista no es válida."],
        [{ round: 0 }, "La ronda no es válida."],
        [{ round: 1.5 }, "La ronda no es válida."],
        [{ round: 21 }, "La ronda va de 1 a 20."],
        [{ durationMinutes: 0 }, "La duración no es válida."],
        [{ durationMinutes: 1_441 }, "La duración no puede pasar de un día."],
        [{ platform: "a".repeat(101) }, "El lugar supera el máximo de 100 caracteres."],
        [{ notes: "a".repeat(2_001) }, "Las notas superan el máximo de 2000 caracteres."],
        [{ meetingUrl: "http://zoom.us/j/1" }, "El link de la reunión tiene que empezar con https://"],
        [{ meetingUrl: "javascript:alert(1)" }, "El link de la reunión tiene que empezar con https://"],
    ])("%j: %s", (extra, expected) => expect(message(extra)).toBe(expected));

    it("un link sin esquema se toma como https", () => {
        expect(interviewSchema.parse({ ...input, meetingUrl: "meet.google.com/abc" }).meetingUrl).toBe("https://meet.google.com/abc");
    });
});

describe("contactSchema", () => {
    const input = { name: " Ana Pérez ", company: "Acme", email: " ana@acme.example ", role: "RECRUITER" };

    it("limpia lo que escribió el usuario; el mail es opcional", () => {
        expect(contactSchema.parse(input)).toEqual({ name: "Ana Pérez", company: "Acme", email: "ana@acme.example", role: "RECRUITER" });
        for (const email of ["", "  ", null, undefined]) expect(contactSchema.parse({ ...input, email }).email).toBeNull();
    });

    it.each(["ana", "ana@", "ana@acme.example?bcc=x@y.example", "ana@acme.example,x@y.example", "Ana <ana@acme.example>", "a@b.example\nBcc: x@y.example"])("%s no es un mail", (email) => {
        expect(contactSchema.safeParse({ ...input, email }).success).toBe(false);
    });

    it.each([{ name: " " }, { company: "" }, { role: "BOSS" }, { name: "a".repeat(201) }, { company: "a".repeat(201) }, { email: `${"a".repeat(250)}@acme.example` }])("%j no sirve", (extra) => {
        expect(contactSchema.safeParse({ ...input, ...extra }).success).toBe(false);
    });
});
