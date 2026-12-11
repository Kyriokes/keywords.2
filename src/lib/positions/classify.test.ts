import { describe, expect, it } from "vitest";
import { findRoleProblems, loadRoles, seedRoleSources } from "../../../prisma/dictionary/roles-data";
import { loadSeed } from "../../../prisma/dictionary/seed-data";
import { buildRoleDictionary, classifyTitle } from "./classify";
import { EXACT_HINTS } from "./rules";

// Diccionario armado con la semilla real; el nombre del rol hace de id
const dictionary = buildRoleDictionary(seedRoleSources());
const classify = (title: string) => {
    const { roleId, seniority } = classifyTitle(title, dictionary);
    return [roleId, seniority];
};

describe("semilla de roles", () => {
    it("no tiene alias compartidos y define los roles que usan las reglas", () => {
        expect(findRoleProblems(loadRoles())).toEqual([]);
    });
});

describe("classifyTitle", () => {
    // [título, rol esperado, seniority esperado]
    const cases: Array<[string, string | null, string | null]> = [
        // Frase de rol, en español e inglés
        ["Frontend Developer", "Frontend Developer", null],
        ["Desarrollador/a Frontend Sr", "Frontend Developer", "SENIOR"],
        ["Front-End Engineer (Remote)", "Frontend Developer", null],
        ["Senior Front End Developer - LATAM", "Frontend Developer", "SENIOR"],
        ["Backend Developer Semi Senior", "Backend Developer", "SEMI_SENIOR"],
        ["Desarrollador Back End Jr.", "Backend Developer", "JUNIOR"],
        ["Full Stack Developer (React + Node)", "Full Stack Developer", null],
        ["Fullstack Engineer Ssr", "Full Stack Developer", "SEMI_SENIOR"],
        ["Programador Web Junior", "Web Developer", "JUNIOR"],
        // "Web" acompaña a un rol más preciso: gana el preciso
        ["Desarrollador/a Web Full Stack", "Full Stack Developer", null],
        ["Programador Web Fullstack Jr", "Full Stack Developer", "JUNIOR"],
        ["Desarrollador Web Backend", "Backend Developer", null],
        ["Web Developer Frontend", "Frontend Developer", null],
        // Una tecnología sola no le gana al rol web nombrado en el título
        ["Programador Web PHP", "Web Developer", null],
        ["Desarrollador Mobile", "Mobile Developer", null],

        // Sin frase de rol: decide la tecnología
        ["React Engineer Semi Senior", "Frontend Developer", "SEMI_SENIOR"],
        ["Ninja React Engineer", "Frontend Developer", null],
        ["Angular Developer", "Frontend Developer", null],
        ["Java Developer", "Backend Developer", null],
        ["Desarrollador Java Senior", "Backend Developer", "SENIOR"],
        ["Python Developer Sr", "Backend Developer", "SENIOR"],
        ["Programador .NET", "Backend Developer", null],
        ["Node.js Developer", "Backend Developer", null],
        ["Java Senior", "Backend Developer", "SENIOR"],
        ["Android Developer", "Mobile Developer", null],
        ["Desarrollador React Native", "Mobile Developer", null],
        ["Flutter Developer Jr", "Mobile Developer", "JUNIOR"],

        // Frontend y backend juntos
        ["Frontend/Backend Developer", "Full Stack Developer", null],
        ["Desarrollador React y Node", "Full Stack Developer", null],

        // Genérico
        ["Software Engineer", "Software Developer", null],
        ["Desarrollador/a de Software Trainee", "Software Developer", "TRAINEE"],
        ["Analista Programador", "Software Developer", null],
        ["JavaScript Developer", "Software Developer", null],

        // La frase específica le gana a la genérica y a la tecnología
        ["Software Engineer Backend (Java)", "Backend Developer", null],
        ["QA Automation Engineer", "QA Automation", null],
        ["Analista QA Automation Sr", "QA Automation", "SENIOR"],
        ["Analista QA", "QA Analyst", null],
        ["Tester Manual Jr", "QA Analyst", "JUNIOR"],
        ["Data Engineer", "Data Engineer", null],
        ["Ingeniero de Datos Sr", "Data Engineer", "SENIOR"],
        ["Analista de Datos", "Data Analyst", null],
        ["Data Scientist Senior", "Data Scientist", "SENIOR"],
        ["Machine Learning Engineer", "AI/ML Engineer", null],
        ["Analista BI", "BI Analyst", null],
        ["Power BI Developer", "BI Analyst", null],
        ["DevOps Engineer", "DevOps Engineer", null],
        ["Cloud Architect", "Cloud Engineer", null],
        ["Arquitecto de Software", "Software Architect", null],
        ["Administrador de Bases de Datos", "Database Administrator", null],

        // Producto, gestión y diseño
        ["Project Manager IT", "Project Manager", null],
        ["Líder de Proyectos", "Project Manager", null],
        ["Scrum Master", "Scrum Master", null],
        ["Product Owner", "Product Owner", null],
        ["Analista Funcional Sr", "Functional Analyst", "SENIOR"],
        ["Diseñador UX/UI", "UX/UI Designer", null],
        ["UI Developer", "Frontend Developer", null],
        ["Soporte Técnico Nivel 1", "IT Support", null],

        // "Lead" como puesto y como seniority
        ["Tech Lead", "Tech Lead", null],
        ["Líder Técnico Backend", "Tech Lead", null],
        ["Lead Frontend Developer", "Frontend Developer", "LEAD"],
        ["Senior Tech Lead", "Tech Lead", "SENIOR"],
    ];

    it.each(cases)("%s", (title, role, seniority) => {
        expect(classify(title)).toEqual([role, seniority]);
    });

    // Palabras que también se usan fuera de IT: solas no alcanzan para asignar un rol
    const notTech = [
        "Community Manager - Redes Sociales",
        "Analista de Redes Sociales",
        "Go To Market Manager",
        "GO TO MARKET MANAGER",
        "Express Delivery Driver",
        "Cajero Express",
        "Spark Driver",
        "Security Guard",
        "Mobile Security Officer",
        "Soporte administrativo",
        "Arquitecto (obras civiles)",
        "Landscape Architect",
        "Vendedor Mobile Accessories",
        "Vendedor de telefonía móvil",
    ];

    it.each(notTech)("no asigna un rol IT a %s", (title) => {
        expect(classify(title)[0]).toBeNull();
    });

    // Las mismas palabras, con otra señal técnica en el título, siguen clasificando
    const stillTech: Array<[string, string]> = [
        ["Network Engineer", "Network Engineer"],
        ["Senior Network Engineer (Cisco)", "Network Engineer"],
        ["Ingeniero de Redes", "Network Engineer"],
        ["Administrador de Redes", "Network Engineer"],
        ["Técnico en Redes", "Network Engineer"],
        ["Especialista en Networking", "Network Engineer"],
        ["Security Engineer", "Security Engineer"],
        ["IT Security Specialist", "Security Engineer"],
        ["Security Analyst", "Security Engineer"],
        ["Security Architect", "Security Engineer"],
        ["Information Security Officer", "Security Engineer"],
        ["Analista de Seguridad Informática", "Security Engineer"],
        ["Soporte IT", "IT Support"],
        ["Soporte de Sistemas", "IT Support"],
        ["Analista de Soporte a Usuarios", "IT Support"],
        ["Mobile Developer", "Mobile Developer"],
        ["Mobile Engineer", "Mobile Developer"],
        ["Programador de aplicaciones móviles", "Mobile Developer"],
        ["Arquitecto Java", "Software Architect"],
        ["Arquitecto de Sistemas", "Software Architect"],
        ["Solutions Architect", "Software Architect"],
        ["Go Developer", "Backend Developer"],
        ["Senior Go Engineer", "Backend Developer"],
        ["Golang Engineer", "Backend Developer"],
        ["Desarrollador Express", "Backend Developer"],
        ["Spring Boot Developer", "Backend Developer"],
        ["Rust Engineer", "Backend Developer"],
        ["Swift Developer", "Mobile Developer"],
        ["Unity Developer", "Game Developer"],
        ["Oracle Developer", "Database Administrator"],
        ["Spark Engineer", "Data Engineer"],
        ["AI Specialist", "AI/ML Engineer"],
        ["Especialista en IA", "AI/ML Engineer"],
    ];

    it.each(stillTech)("%s sigue siendo %s", (title, role) => {
        expect(classify(title)[0]).toBe(role);
    });

    // Una palabra de puesto ("analista", "lead", "consultor", "N1") junto a la palabra ambigua
    // ya alcanza como señal técnica
    const withJobWord: Array<[string, string, string | null]> = [
        ["Analista de Soporte", "IT Support", null],
        ["Soporte N1", "IT Support", null],
        ["Soporte Nivel 2", "IT Support", null],
        ["Coordinador de Soporte", "IT Support", null],
        ["Especialista en Soporte", "IT Support", null],
        ["Security Lead", "Security Engineer", "LEAD"],
        ["Security Specialist", "Security Engineer", null],
        ["Consultor de Security", "Security Engineer", null],
        ["Analista de Redes", "Network Engineer", null],
        ["Analista de Redes Sr", "Network Engineer", "SENIOR"],
        ["Mobile Lead", "Mobile Developer", "LEAD"],
        ["Arquitecto de Integración", "Software Architect", null],
        ["Arquitecto Empresarial", "Software Architect", null],
        ["Consultor Oracle", "Database Administrator", null],
        ["Oracle EBS Consultant", "Database Administrator", null],
        ["Node Lead", "Backend Developer", "LEAD"],
        ["Go Lead", "Backend Developer", "LEAD"],
        ["Rust Specialist", "Backend Developer", null],
    ];

    it.each(withJobWord)("%s es %s", (title, role, seniority) => {
        expect(classify(title)).toEqual([role, seniority]);
    });

    // Las tecnologías de escritura exacta también valen TODO EN MAYÚSCULAS, y en minúsculas
    // pegadas a una palabra de desarrollo ("desarrollador go")
    const exactVariants: Array<[string, string]> = [
        ["NODE DEVELOPER", "Backend Developer"],
        ["SWIFT DEVELOPER", "Mobile Developer"],
        ["GO DEVELOPER SR", "Backend Developer"],
        ["UNITY DEVELOPER", "Game Developer"],
        ["ORACLE DEVELOPER", "Database Administrator"],
        ["desarrollador go", "Backend Developer"],
        ["spring developer", "Backend Developer"],
        ["programador unity", "Game Developer"],
        ["node developer", "Backend Developer"],
        ["swift developer", "Mobile Developer"],
        ["rust engineer", "Backend Developer"],
        ["Desarrollador en Go", "Backend Developer"],
    ];

    it.each(exactVariants)("%s es %s", (title, role) => {
        expect(classify(title)[0]).toBe(role);
    });

    // Frases que no son IT aunque el título traiga una palabra de puesto
    const stillNotTech = [
        "Analista de Redes Sociales",
        "Especialista en Redes Sociales",
        "Coordinador de Redes Sociales",
        "Community Manager / Redes Sociales Lead",
        "Social Media Analyst",
        "Go To Market Lead",
        "GO TO MARKET ANALYST",
        "Go-To-Market Specialist",
        "Analista de Soporte Administrativo",
        "Coordinador de Soporte Administrativo",
        "Security Guard Lead",
        "Coordinador de Seguridad e Higiene",
        "Lead Generation Specialist",
        "Spark Driver",
        "SPARK DRIVER",
        "EXPRESS DELIVERY DRIVER",
        "Security Officer",
        "Analista de Marketing Mobile",
        "Mobile Marketing Specialist",
        "Arquitecto (obras civiles)",
        "Consultor Inmobiliario",
    ];

    it.each(stillNotTech)("tampoco asigna un rol IT a %s", (title) => {
        expect(classify(title)[0]).toBeNull();
    });

    it("una tecnología de nombre ambiguo solo cuenta con su escritura exacta", () => {
        // "express" en minúscula es la palabra común: decide el rol genérico, no Backend
        expect(classify("Developer para app de delivery express")[0]).toBe("Software Developer");
        expect(classify("Express Developer")[0]).toBe("Backend Developer");
    });

    it("los hints de escritura exacta son los mismos que el diccionario de tecnologías marca como exactos", () => {
        const exactInSeed = new Set(
            loadSeed().flatMap((entry) => entry.aliases.flatMap((alias) => (alias.exactText ? [alias.exactText] : [])))
        );
        for (const hint of EXACT_HINTS) {
            expect(exactInSeed, hint).toContain(hint);
        }
    });

    it("deja sin clasificar lo que no es un rol del diccionario", () => {
        for (const title of ["Vendedor", "Administrativo Contable", "Oferta Laboral", "Chofer con registro", ""]) {
            expect(classify(title), title).toEqual([null, null]);
        }
    });

    it("detecta el seniority aunque no reconozca el rol", () => {
        expect(classify("Vendedor Senior")).toEqual([null, "SENIOR"]);
    });

    it("lead, staff, principal y middle no son un nivel si no acompañan a un rol reconocido", () => {
        expect(classify("Lead Generation Specialist")).toEqual([null, null]);
        expect(classify("Staff Accountant")).toEqual([null, null]);
        expect(classify("Middle Office Analyst")).toEqual([null, null]);
        expect(classify("Mid Market Account Executive")).toEqual([null, null]);
        expect(classify("Principal Investigator")).toEqual([null, null]);
        // Hay rol, pero la palabra no está pegada a él
        expect(classify("Middle Office Developer")).toEqual(["Software Developer", null]);
        expect(classify("Staff Augmentation - Java Developer")).toEqual(["Backend Developer", null]);
    });

    it.each([
        ["Staff Software Engineer", "Software Developer", "LEAD"],
        ["Principal Data Scientist", "Data Scientist", "LEAD"],
        ["Desarrollador Principal", "Software Developer", "LEAD"],
        ["QA Lead", "QA Analyst", "LEAD"],
        ["Java Developer Lead", "Backend Developer", "LEAD"],
        ["Lead Go Engineer", "Backend Developer", "LEAD"],
        ["Middle Backend Developer", "Backend Developer", "SEMI_SENIOR"],
        ["Backend Developer Mid", "Backend Developer", "SEMI_SENIOR"],
        ["Líder de Ventas", null, "LEAD"],
    ])("%s: la palabra pegada al rol sí es el nivel", (title, role, seniority) => {
        expect(classify(title)).toEqual([role, seniority]);
    });

    it("reconoce Mid-Senior en sus distintas escrituras", () => {
        expect(classify("Mid-Senior Backend Developer")).toEqual(["Backend Developer", "SEMI_SENIOR"]);
        expect(classify("Mid Senior Backend Developer")).toEqual(["Backend Developer", "SEMI_SENIOR"]);
        expect(classify("Backend Developer (Mid-Senior level)")).toEqual(["Backend Developer", "SEMI_SENIOR"]);
    });

    it("con dos niveles distintos en el título no elige ninguno", () => {
        expect(classify("QA Senior/Junior")).toEqual(["QA Analyst", null]);
        expect(classify("Desarrollador Jr / Ssr")).toEqual(["Software Developer", null]);
        expect(classify("Senior Staff Software Engineer")).toEqual(["Software Developer", null]);
        // El mismo nivel escrito dos veces no es un conflicto
        expect(classify("Senior Backend Developer (Sr)")).toEqual(["Backend Developer", "SENIOR"]);
    });

    it("con dos niveles informa aparte el más alto, para los filtros de nivel", () => {
        const highest = (title: string) => classifyTitle(title, dictionary).highestSeniority;
        expect(highest("Sr/Ssr Developer")).toBe("SENIOR");
        expect(highest("Ssr/Sr Java Developer")).toBe("SENIOR");
        expect(highest("Semi Senior / Senior Frontend")).toBe("SENIOR");
        expect(highest("Desarrollador Jr / Ssr")).toBe("SEMI_SENIOR");
        expect(highest("Trainee / Junior QA")).toBe("JUNIOR");
        expect(highest("Senior Staff Software Engineer")).toBe("LEAD");
        // Con un solo nivel es ese nivel, y sin nivel queda null
        expect(highest("Backend Developer Jr")).toBe("JUNIOR");
        expect(highest("Backend Developer")).toBeNull();
        expect(classifyTitle("Sr/Ssr Developer", dictionary).seniority).toBeNull();
    });

    it("el núcleo conserva las palabras que no eran un nivel y pierde todas las que sí", () => {
        const core = (title: string) => classifyTitle(title, dictionary).core;
        expect(core("Lead Generation Specialist")).toBe("lead generation specialist");
        expect(core("Staff Accountant")).toBe("staff accountant");
        expect(core("QA Senior/Junior")).toBe("qa");
        expect(core("Lead Frontend Developer")).toBe("frontend developer");
    });

    it("arma un núcleo sin seniority ni relleno, para agrupar títulos parecidos", () => {
        const core = (title: string) => classifyTitle(title, dictionary).core;
        expect(core("Vendedor de Software Sr - Remoto")).toBe("vendedor software");
        expect(core("Vendedor de software (Semi Senior)")).toBe("vendedor software");
        expect(core("Senior Growth Hacker LATAM")).toBe("growth hacker");
    });
});
