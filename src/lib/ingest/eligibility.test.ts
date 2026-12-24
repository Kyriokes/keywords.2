import { describe, expect, it } from "vitest";
import {
    checkEligibility,
    detectWorkMode,
    extractYearsRequired,
    inferSeniority,
    isValidAvoidPhrase,
    mentionsPhrase,
    requiredLanguage,
    type EligibilityRules,
    type OfferForEligibility,
} from "./eligibility";

const rules: EligibilityRules = {
    workModes: ["REMOTE", "REMOTE_US_HOURS", "HYBRID"],
    seniorityPolicy: "FLEXIBLE",
    minScore: 40,
    minRelocationSalaryUsd: null,
};

function offer(fields: Partial<OfferForEligibility>): OfferForEligibility {
    return { source: "greenhouse", title: "Full Stack Developer", location: null, description: "React, Node.js y TypeScript.", seniority: null, ...fields };
}

const EM_SPACE = String.fromCodePoint(0x2003);

describe("extractYearsRequired", () => {
    it("lee los años pedidos en inglés", () => {
        expect(extractYearsRequired("You have 3+ years of experience with React.")).toBe(3);
        expect(extractYearsRequired("Minimum of 4 years professional experience in software development")).toBe(4);
    });

    it("toma el piso de un rango", () => {
        expect(extractYearsRequired("3-5 years of experience building web apps")).toBe(3);
    });

    it("lee los años pedidos en español", () => {
        expect(extractYearsRequired("Contar con al menos 2 años de experiencia como desarrollador.")).toBe(2);
        expect(extractYearsRequired("Experiencia mínima de 5 años en Node.js")).toBe(5);
    });

    it("se queda con el mayor de los requisitos", () => {
        expect(extractYearsRequired("2+ years with AWS. 5+ years of experience in web development.")).toBe(5);
    });

    it("ignora los años que no hablan de experiencia", () => {
        expect(extractYearsRequired("We have been building products for 10 years. React experience is a plus.")).toBeNull();
        expect(extractYearsRequired("With 25 years of experience in the market, our company...")).toBeNull();
    });

    it("acepta varios espacios, los Unicode y un salto de línea entre el número y los años", () => {
        expect(extractYearsRequired("3  +  years of experience")).toBe(3);
        expect(extractYearsRequired(`4${EM_SPACE}years of experience`)).toBe(4);
        expect(extractYearsRequired("Experiencia: 2\naños")).toBe(2);
    });

    it("no se traba con una tira enorme de espacios", () => {
        const padding = ` ${EM_SPACE}`.repeat(40_000);
        const start = performance.now();
        expect(extractYearsRequired(`1${padding}x 2${padding}`)).toBeNull();
        expect(performance.now() - start).toBeLessThan(500);
    });
});

describe("detectWorkMode", () => {
    it("los portales de remoto son remotos salvo que digan otra cosa", () => {
        expect(detectWorkMode(offer({ source: "remotive", location: "Worldwide" }))).toBe("REMOTE");
    });

    it("reconoce híbrido y presencial en el título o la ubicación", () => {
        expect(detectWorkMode(offer({ title: "Desarrollador Full Stack - Híbrido" }))).toBe("HYBRID");
        expect(detectWorkMode(offer({ location: "Buenos Aires (On-site)" }))).toBe("ONSITE");
    });

    it("detecta cuando el remoto pide horario de EE.UU.", () => {
        const description = "Fully remote. You must overlap with EST business hours.";
        expect(detectWorkMode(offer({ source: "remoteok", description }))).toBe("REMOTE_US_HOURS");
    });

    it("devuelve null si no hay pistas", () => {
        expect(detectWorkMode(offer({}))).toBeNull();
    });
});

describe("modalidad que solo se lee cuando el portal manda una pista (Bumeran)", () => {
    const hinted = (fields: Partial<OfferForEligibility>) =>
        offer({ source: "bumeran", location: "Palermo, Buenos Aires", workModeHint: "ONSITE", ...fields });
    const mode = (description: string) => detectWorkMode(hinted({ description }));

    it('"home-office" y "homeoffice" cuentan como "home office"', () => {
        for (const text of ["100% home-office", "Homeoffice full time", "Modalidad HOME-OFFICE."]) {
            expect(mode(text), text).toBe("REMOTE");
        }
        expect(detectWorkMode(hinted({ title: "Desarrollador React (Home-Office)" }))).toBe("REMOTE");
        expect(detectWorkMode(hinted({ location: "Homeoffice, Buenos Aires" }))).toBe("REMOTE");
    });

    it("el trabajo a distancia es remoto", () => {
        const texts = [
            "Trabajo a distancia",
            "Modalidad a distancia.",
            "Puesto a distancia.",
            "Tarea a distancia.",
            "Las tareas a distancia se coordinan por chat.",
            "Vas a trabajar a distancia.",
            "100% a distancia",
        ];
        for (const text of texts) expect(mode(text), text).toBe("REMOTE");
        expect(detectWorkMode(hinted({ title: "Desarrollador - Trabajo a Distancia" }))).toBe("REMOTE");
    });

    it('"a distancia" no cuenta si no habla del puesto', () => {
        for (const text of ["Educación a distancia.", "Capacitación a distancia.", "Ventas a distancia.", "Universidad a distancia."]) {
            expect(mode(text), text).toBe("ONSITE");
        }
    });

    it("la modalidad mixta es híbrida", () => {
        for (const text of ["Modalidad mixta", "Esquema mixto.", "Trabajo mixto.", "Formato mixto."]) {
            expect(mode(text), text).toBe("HYBRID");
        }
        expect(detectWorkMode(hinted({ title: "Desarrollador - Modalidad Mixta" }))).toBe("HYBRID");
    });

    it('"mixto" no cuenta si no habla de la modalidad', () => {
        for (const text of ["Equipo mixto.", "Atención a público mixto.", "Manejo de cartera mixta."]) {
            expect(mode(text), text).toBe("ONSITE");
        }
    });

    it("lo negado no es remoto", () => {
        const texts = [
            "Sin home-office.",
            "Sin home office.",
            "No se ofrece home office.",
            "No hay home office",
            "No es trabajo a distancia.",
            "No es un puesto remoto.",
            "No contamos con la posibilidad de home office.",
            "Puesto no remoto.",
            "Sin home office ni trabajo remoto.",
            "No se realiza home office.",
            "No está disponible el home office.",
            "No está disponible la modalidad de trabajo remoto.",
            "El puesto no contempla home office.",
            "La empresa no admite home office.",
            "Home office: no",
            "Home office: No. Zona Palermo",
            "- Home office: no\n- Horario: 9 a 18",
            "El home office no está disponible.",
        ];
        for (const text of texts) expect(mode(text), text).toBe("ONSITE");
        expect(detectWorkMode(hinted({ title: "Desarrollador (sin home office)" }))).toBe("ONSITE");
    });

    it("la negación de otra cosa no tapa que es remoto", () => {
        const texts = [
            "No es necesario ir a la oficina: home office.",
            "Sin horario fijo, home office.",
            "Sin límite de días de home office.",
            "No es presencial sino remoto.",
            "¿Viajes? No\nHome office",
            "Sin home office el primer mes. Después, trabajo remoto.",
            "Home office: no hace falta venir a la oficina.",
            "Se realiza home office.",
            "El puesto contempla home office.",
        ];
        for (const text of texts) expect(mode(text), text).toBe("REMOTE");
        expect(mode("No es 100% remoto: es híbrido.")).toBe("HYBRID");
    });

    it("estudiar a distancia no es trabajar a distancia", () => {
        const texts = [
            "Capacitación 100% a distancia.",
            "Estudiantes de carrera (modalidad a distancia).",
            "Tecnicatura en Programación (modalidad a distancia).",
            "Cursada en modalidad a distancia.",
            "Educación en modalidad a distancia.",
            "Estudios en modalidad a distancia.",
        ];
        for (const text of texts) expect(mode(text), text).toBe("ONSITE");
        for (const text of ["Capacitación y trabajo a distancia.", "Estudios secundarios. Modalidad a distancia."]) {
            expect(mode(text), text).toBe("REMOTE");
        }
    });

    it('"Modalidad: mixta" es híbrida y un equipo mixto no', () => {
        for (const text of ["Modalidad: mixta", "Modalidad de trabajo mixta.", "Modalidad de trabajo: mixta", "Esquema de trabajo mixto."]) {
            expect(mode(text), text).toBe("HYBRID");
        }
        expect(mode("Vas a sumarte a un equipo de trabajo mixto.")).toBe("ONSITE");
    });

    it("un texto armado para trabar la lectura no la traba", () => {
        const started = Date.now();
        for (const piece of ["no se es de la ", "sin ", "carrera en modalidad ", "carrera (", "modalidad de trabajo "]) mode(piece.repeat(40_000));
        mode(`no${" ".repeat(200_000)}`);
        expect(Date.now() - started).toBeLessThan(2_000);
    });

    it("mantiene la precedencia: título y ubicación antes que el texto; híbrido, remoto y presencial en el texto", () => {
        expect(detectWorkMode(hinted({ title: "Desarrollador Presencial", description: "100% home-office" }))).toBe("ONSITE");
        expect(detectWorkMode(hinted({ title: "Desarrollador (Homeoffice)", description: "Modalidad mixta" }))).toBe("REMOTE");
        expect(mode("Home-office con esquema mixto.")).toBe("HYBRID");
        expect(mode("Entrevista presencial, después trabajo a distancia.")).toBe("REMOTE");
    });

    it("no bloquea como presencial a quien solo acepta remoto o híbrido", () => {
        for (const description of ["100% home-office", "Trabajo a distancia", "Modalidad mixta"]) {
            expect(checkEligibility(hinted({ description }), rules).blockers, description).toEqual([]);
        }
    });

    it("sin pista del portal todo sigue como antes", () => {
        for (const description of ["100% home-office", "Homeoffice full time", "Trabajo a distancia", "Modalidad mixta", "Modalidad: mixta"]) {
            expect(detectWorkMode(offer({ description })), description).toBeNull();
            expect(checkEligibility(offer({ description }), rules).warnings, description).toEqual(["modalidad sin indicar"]);
        }
        for (const description of ["Sin home office.", "No es un puesto remoto."]) {
            expect(detectWorkMode(offer({ description })), description).toBe("REMOTE");
        }
    });
});

describe("checkEligibility", () => {
    it("acepta un remoto para LatAm sin bloqueos", () => {
        const result = checkEligibility(offer({ source: "remotive", location: "LATAM" }), rules);
        expect(result.blockers).toEqual([]);
        expect(result.minScore).toBe(40);
        expect(result.summary).toBe("Remoto");
    });

    it("descarta ubicaciones fuera de la región", () => {
        expect(checkEligibility(offer({ source: "remotive", location: "USA, Canada" }), rules).blockers).toEqual([
            "Solo para USA, Canada",
        ]);
        expect(checkEligibility(offer({ location: "Remote - US" }), rules).blockers).toEqual(["Solo para Remote - US"]);
    });

    it("acepta Americas, worldwide y Argentina en la ubicación", () => {
        for (const location of ["Americas", "Worldwide", "Argentina, Brazil", "Remote", "Latin America"]) {
            expect(checkEligibility(offer({ source: "remotive", location }), rules).blockers, location).toEqual([]);
        }
    });

    it("descarta las que piden ciudadanía o clearance", () => {
        const description = "Applicants must be US citizens and able to obtain a security clearance.";
        expect(checkEligibility(offer({ description }), rules).blockers).toContain("Pide ciudadanía o clearance");
    });

    it("descarta las que exigen vivir en otro país", () => {
        const description = "Remote role. Candidates must be located in the United States.";
        expect(checkEligibility(offer({ source: "remoteok", description }), rules).blockers).toEqual([
            "Exige vivir en United States",
        ]);
    });

    it("acepta las que exigen vivir en la región", () => {
        const description = "Remote role. You must be based in Latin America.";
        expect(checkEligibility(offer({ source: "remoteok", description }), rules).blockers).toEqual([]);
    });

    it("descarta las que piden permiso de trabajo de otro país", () => {
        const description = "You must be authorized to work in the UK.";
        expect(checkEligibility(offer({ source: "remotive", description }), rules).blockers).toEqual([
            "Pide permiso de trabajo en UK",
        ]);
    });

    it("muestra solo el país en el permiso de trabajo", () => {
        const description = "You must be authorized to work in the United States without current or future sponsorship.";
        expect(checkEligibility(offer({ source: "remotive", description }), rules).blockers).toEqual([
            "Pide permiso de trabajo en United States",
        ]);
    });

    it("con una ubicación de afuera da un solo motivo, sin la modalidad", () => {
        const blockers = (location: string) => checkEligibility(offer({ source: "getonbrd", location }), rules).blockers;
        expect(blockers("Híbrido · Santiago, Chile")).toEqual(["Solo para Santiago, Chile"]);
        expect(blockers("Presencial · Santiago, Chile")).toEqual(["Solo para Santiago, Chile"]);
        expect(blockers("Remoto desde Colombia, Costa Rica")).toEqual(["Solo para Colombia, Costa Rica"]);
    });

    it("descarta las que piden mudarse", () => {
        const description = "Hybrid position in Madrid. Willingness to relocate is required.";
        expect(checkEligibility(offer({ description }), rules).blockers).toContain("Pide mudanza");
    });

    it("acepta híbrido en Buenos Aires y descarta híbrido en otra ciudad", () => {
        expect(checkEligibility(offer({ title: "Backend Developer (Híbrido)", location: "Palermo, CABA" }), rules).blockers).toEqual([]);
        expect(checkEligibility(offer({ title: "Backend Developer (Híbrido)", location: "Córdoba, Argentina" }), rules).blockers).toEqual([
            "Híbrido fuera de Buenos Aires",
        ]);
    });

    it("descarta presencial cuando no está entre las modalidades aceptadas", () => {
        expect(checkEligibility(offer({ title: "Desarrollador Presencial", location: "CABA" }), rules).blockers).toEqual(["Presencial"]);
    });

    it("descarta los puestos de liderazgo", () => {
        expect(checkEligibility(offer({ title: "Tech Lead Full Stack" }), rules).blockers).toEqual(["Puesto de liderazgo"]);
        expect(checkEligibility(offer({ title: "Engineering Manager" }), rules).blockers).toEqual(["Puesto de liderazgo"]);
        expect(checkEligibility(offer({ title: "Staff Engineer", seniority: "LEAD" }), rules).blockers).toEqual(["Puesto de liderazgo"]);
    });

    it("acepta Senior si piden hasta 5 años, pero le exige más score", () => {
        const result = checkEligibility(
            offer({ title: "Senior Full Stack Developer", seniority: "SENIOR", description: "4+ years of experience with React." }),
            rules
        );
        expect(result.blockers).toEqual([]);
        expect(result.minScore).toBe(60);
        expect(result.summary).toBe("Senior · pide 4 años");
    });

    it("descarta Senior que pide más de 5 años", () => {
        const result = checkEligibility(
            offer({ title: "Senior Backend Developer", seniority: "SENIOR", description: "8+ years of experience in backend." }),
            rules
        );
        expect(result.blockers).toEqual(["Senior: pide 8 años"]);
    });

    it("descarta cualquier puesto que pida más de 5 años", () => {
        const result = checkEligibility(offer({ description: "7 years of experience developing web apps." }), rules);
        expect(result.blockers).toEqual(["Pide 7 años de experiencia"]);
    });

    it("con la política solo Jr/SSr descarta Senior y más de 3 años", () => {
        const juniorOnly: EligibilityRules = { ...rules, seniorityPolicy: "JUNIOR_ONLY" };
        expect(checkEligibility(offer({ title: "Senior Developer", seniority: "SENIOR" }), juniorOnly).blockers).toEqual(["Senior"]);
        expect(checkEligibility(offer({ description: "4 years of experience with Node." }), juniorOnly).blockers).toEqual([
            "Pide 4 años de experiencia",
        ]);
    });

    it("con la política todo menos Lead acepta cualquier Senior", () => {
        const any: EligibilityRules = { ...rules, seniorityPolicy: "ANY" };
        const result = checkEligibility(
            offer({ title: "Senior Developer", seniority: "SENIOR", description: "10 years of experience." }),
            any
        );
        expect(result.blockers).toEqual([]);
        expect(result.minScore).toBe(40);
    });

    it("descarta el horario de EE.UU. si no está entre las modalidades", () => {
        const noUsHours: EligibilityRules = { ...rules, workModes: ["REMOTE", "HYBRID"] };
        const description = "Remote. Must work Pacific Time hours.";
        expect(checkEligibility(offer({ source: "remotive", description }), noUsHours).blockers).toEqual(["Horario de EE.UU."]);
    });

    it("muestra el sueldo publicado en el resumen", () => {
        const result = checkEligibility(offer({ source: "remotive", location: "LATAM", salaryUsdMonthly: 3200 }), rules);
        expect(result.summary).toBe("Remoto · 3.200 USD/mes");
    });
});

describe("excepción de mudanza", () => {
    const relocation = { ...rules, minRelocationSalaryUsd: 2500 };
    const madrid = offer({
        title: "Full Stack Developer",
        location: "Madrid, Spain",
        description: "Hybrid role in Madrid. Willingness to relocate is required. Visa sponsorship available.",
    });

    it("acepta la mudanza si el sueldo publicado supera el mínimo, aunque la ubicación sea de afuera", () => {
        const result = checkEligibility({ ...madrid, salaryUsdMonthly: 4500 }, relocation);
        expect(result.blockers).toEqual([]);
        expect(result.summary).toBe("Híbrido · pide mudanza · 4.500 USD/mes");
    });

    it("la descarta si el sueldo no supera el mínimo", () => {
        expect(checkEligibility({ ...madrid, salaryUsdMonthly: 2500 }, relocation).blockers).toEqual(["Pide mudanza (sueldo 2.500 USD/mes)"]);
    });

    it("la descarta si no publica sueldo", () => {
        expect(checkEligibility(madrid, relocation).blockers).toEqual(["Pide mudanza sin sueldo publicado"]);
    });

    it("con solo el máximo publicado no alcanza para aceptar la mudanza", () => {
        // "Hasta 7.500" no dice cuánto se cobra: el máximo no se compara contra el mínimo para mudarse
        expect(checkEligibility({ ...madrid, salaryMaxUsdMonthly: 7500 }, relocation).blockers).toEqual(["Pide mudanza sin sueldo publicado"]);
    });

    it("sin mínimo configurado, la mudanza siempre descarta", () => {
        expect(checkEligibility({ ...madrid, salaryUsdMonthly: 9000 }, rules).blockers).toContain("Pide mudanza");
    });

    it("aunque acepte la mudanza, sigue descartando ciudadanía y permisos de trabajo", () => {
        const description = `${madrid.description} You must be authorized to work in the EU.`;
        expect(checkEligibility({ ...madrid, description, salaryUsdMonthly: 6000 }, relocation).blockers).toEqual([
            "Pide permiso de trabajo en EU",
        ]);
    });
});

describe("ofertas que no son empleos de desarrollo", () => {
    it("descarta las pasantías y puestos sin sueldo", () => {
        expect(checkEligibility(offer({ title: "Software Engineer Internship (UNPAID)" }), rules).blockers).toContain("Sin sueldo");
        expect(checkEligibility(offer({ title: "Desarrollador Web", description: "Pasantía no remunerada de 3 meses." }), rules).blockers).toContain("Sin sueldo");
    });

    it("descarta las tareas para entrenar o evaluar IA", () => {
        for (const title of [
            "Software Engineer, AI Coding Tasks (Contract)",
            "LATAM Software Engineers: Coding Tasks for AI Evaluation",
            "Freelance grabación de tareas cotidianas para proyecto de IA",
            "AI Trainer - Software Engineering",
            "Data Annotation Specialist (Python)",
        ]) {
            expect(checkEligibility(offer({ title }), rules).blockers, title).toEqual(["Tareas para entrenar IA"]);
        }
    });

    it("no confunde los puestos de desarrollo con IA", () => {
        for (const title of ["AI Frontend Developer", "Full Stack AI Engineer", "AI Automation Engineer — Contract", "Backend Engineer, Agent Tools (LATAM)"]) {
            expect(checkEligibility(offer({ title }), rules).blockers, title).toEqual([]);
        }
    });

    it("descarta las tareas de IA y el voluntariado aunque el título parezca normal", () => {
        // Xperteez: "Frontend Engineer, Remote - Contract" y en el cuerpo se cobra por tarea
        expect(
            checkEligibility(offer({ title: "Frontend Engineer, Remote - Contract", description: "You will be paid per task completed. React experience." }), rules).blockers
        ).toEqual(["Tareas para entrenar IA"]);
        expect(checkEligibility(offer({ description: "Help us train AI models by reviewing code. Remote." }), rules).blockers).toEqual(["Tareas para entrenar IA"]);
        // SIL International: "Web Developer" voluntario
        expect(checkEligibility(offer({ title: "Web Developer", description: "This is a volunteer position with our ministry. React, Node." }), rules).blockers).toEqual(["Sin sueldo"]);
    });

    it("descarta las convocatorias que no son una vacante concreta", () => {
        expect(checkEligibility(offer({ title: "Backend Developer - Talent Pool" }), rules).blockers).toEqual(["No es una vacante concreta"]);
        expect(checkEligibility(offer({ title: "Software Developer (Always Recruiting)" }), rules).blockers).toEqual(["No es una vacante concreta"]);
        expect(checkEligibility(offer({ description: "Join our talent community and we'll reach out when a role opens. React, Node." }), rules).blockers).toEqual([
            "No es una vacante concreta",
        ]);
        // La frase de cierre habitual no es un talent pool
        expect(checkEligibility(offer({ description: "React, Node. We will keep your CV for future opportunities." }), rules).blockers).toEqual([]);
    });

    it("el pie que invita a la talent community no convierte una vacante en convocatoria", () => {
        const footer = "Not the right fit? Join our Talent Community to hear about future roles.";
        expect(checkEligibility(offer({ description: `React, Node and TypeScript. Remote in LATAM. ${footer}` }), rules).blockers).toEqual([]);
        const long = `${"We build payments software with React, Node and TypeScript. ".repeat(20)}${footer}`;
        expect(checkEligibility(offer({ description: long }), rules).blockers).toEqual([]);
        // Al comienzo del aviso sí es una convocatoria, por largo que sea el resto
        const pool = `This is an evergreen requisition for our talent pool. ${"React, Node and TypeScript. ".repeat(40)}`;
        expect(checkEligibility(offer({ description: pool }), rules).blockers).toEqual(["No es una vacante concreta"]);
    });

    it("en un puesto de IA/ML, entrenar modelos o etiquetar datos es el trabajo y no una tarea a destajo", () => {
        const training = "You will train LLM models and own our data labeling pipeline. Python, React.";
        expect(checkEligibility(offer({ title: "AI/ML Engineer", description: training }), rules).blockers).toEqual([]);
        expect(
            checkEligibility(offer({ title: "Machine Learning Engineer", description: "You will fine-tune and train AI models in PyTorch." }), rules).blockers
        ).toEqual([]);
        // El rol que detectó el clasificador también cuenta, aunque el título no lo diga
        expect(checkEligibility(offer({ title: "Engineer, Applied Research", roleName: "AI/ML Engineer", description: training }), rules).blockers).toEqual([]);
        // Cobrar por tarea sigue descartando, sea cual sea el puesto
        expect(
            checkEligibility(offer({ title: "AI/ML Engineer", description: "Train AI models from home. You will be paid per task completed." }), rules).blockers
        ).toEqual(["Tareas para entrenar IA"]);
        // La palabra "AI" sola en el título no hace de IA al puesto (el rol del clasificador sí)
        const remotasks = "Remotasks style: train AI models, earn money, flexible hours.";
        expect(
            checkEligibility(offer({ title: "Python Developer - AI", roleName: "Backend Developer", description: remotasks }), rules).blockers
        ).toEqual(["Tareas para entrenar IA"]);
        expect(checkEligibility(offer({ title: "Coding Expert for AI", description: remotasks }), rules).blockers).toEqual(["Tareas para entrenar IA"]);
        // Y en un puesto que no es de IA, entrenar modelos sigue siendo la señal
        expect(checkEligibility(offer({ description: training }), rules).blockers).toEqual(["Tareas para entrenar IA"]);
    });
});

describe("idioma", () => {
    it("descarta un aviso escrito en otro idioma", () => {
        const greek = "Ζητείται προγραμματιστής για την ανάπτυξη εφαρμογών με React και Node.js. Απαραίτητη η εμπειρία σε παρόμοια θέση και η γνώση αγγλικών.";
        const result = checkEligibility(offer({ source: "himalayas", title: "Backend / Full Stack Developer", description: greek }), rules);
        expect(result.blockers).toEqual(["Aviso en otro idioma"]);
        expect(result.language).toBe("other");
    });

    it("descarta las que exigen otro idioma y acepta cuando es un plus", () => {
        expect(checkEligibility(offer({ description: "Fluent German is required for this role. React, Node." }), rules).blockers).toEqual(["Pide alemán"]);
        expect(checkEligibility(offer({ description: "Russian-speaking candidates only. NestJS, Go." }), rules).blockers).toEqual(["Pide ruso"]);
        expect(checkEligibility(offer({ description: "Portugués avanzado excluyente. React y Node." }), rules).blockers).toEqual(["Pide portugués"]);
        expect(checkEligibility(offer({ description: "Portuguese is a plus. React, Node." }), rules).blockers).toEqual([]);
        expect(checkEligibility(offer({ description: "We serve customers in Germany and France. React, Node." }), rules).blockers).toEqual([]);
    });

    it("una exigencia que se refiere al inglés no hace exigido al idioma de al lado", () => {
        expect(requiredLanguage("We work with a German client; English professional level required.")).toBeNull();
        expect(requiredLanguage("Our French partners; English is required.")).toBeNull();
        expect(requiredLanguage("German and English are required.")).toBe("alemán");
        expect(requiredLanguage("Fluent English and German required.")).toBe("alemán");
        expect(requiredLanguage("German: C1. English: B2.")).toBe("alemán");
    });

    it("requiredLanguage devuelve el idioma en castellano", () => {
        expect(requiredLanguage("Must be a native French speaker.")).toBe("francés");
        expect(requiredLanguage("Nice to have: Italian.")).toBeNull();
    });

    it("no confunde el verbo o el sustantivo «polish» con el idioma polaco", () => {
        expect(requiredLanguage("You must polish interactions and ship professional-grade UI")).toBeNull();
        expect(requiredLanguage("Attention to polish is a must")).toBeNull();
        // Al comienzo de una oración o de una viñeta el verbo también va con mayúscula
        expect(requiredLanguage("Polish and ship professional-grade UI. Must have React experience.")).toBeNull();
        expect(requiredLanguage("What you will do:\n- Polish the product until it shines; advanced CSS is a must")).toBeNull();
        expect(
            checkEligibility(offer({ description: "You must polish interactions and ship professional-grade UI. React, Node." }), rules).blockers
        ).toEqual([]);
    });

    it("sigue descartando las que piden polaco", () => {
        expect(requiredLanguage("Fluent in Polish and English is required.")).toBe("polaco");
        expect(requiredLanguage("We are looking for a native Polish speaker.")).toBe("polaco");
        expect(requiredLanguage("Languages: Polish (C1), English (B2).")).toBe("polaco");
        expect(requiredLanguage("Polish language is mandatory for this role.")).toBe("polaco");
        expect(requiredLanguage("Polish and English are required.")).toBe("polaco");
        expect(requiredLanguage("Polaco avanzado excluyente.")).toBe("polaco");
        expect(requiredLanguage("Knowledge of Polish is a plus.")).toBeNull();
        // Resaltado en mayúsculas, o al comienzo de una viñeta con "is a must"
        expect(requiredLanguage("Must speak POLISH fluently.")).toBe("polaco");
        expect(requiredLanguage("Requirements:\n- Polish is a must")).toBe("polaco");
        expect(checkEligibility(offer({ description: "Fluent Polish is required for this role. React, Node." }), rules).blockers).toEqual(["Pide polaco"]);
    });
});

describe("nivel deducido", () => {
    it("lee el nivel numérico del título", () => {
        expect(inferSeniority("Software Engineer 4", "")).toBe("SENIOR");
        expect(inferSeniority("Software Engineer III", "")).toBe("SENIOR");
        expect(inferSeniority("Software Engineer II", "")).toBe("SEMI_SENIOR");
        expect(inferSeniority("Backend Developer L5", "")).toBe("SENIOR");
    });

    it("lee cómo presenta el puesto el comienzo de la descripción", () => {
        expect(inferSeniority("Full Stack Developer (Java, React) - Remote LATAM", "We are looking for a Senior Full Stack Developer to join our team.")).toBe("SENIOR");
        expect(inferSeniority("Web Developer", "Entry level position, no experience required. You will learn React.")).toBe("JUNIOR");
        expect(inferSeniority("Developer", "Buscamos un perfil semi senior para el equipo de pagos.")).toBe("SEMI_SENIOR");
        // "senior" como adjetivo de otra cosa no cambia el nivel
        expect(inferSeniority("Developer", "You will report to our senior leadership team.")).toBeNull();
        expect(inferSeniority("Developer", "React, Node.")).toBeNull();
    });

    it("un Senior deducido pide más match y queda avisado", () => {
        // NeueHealth "Software Engineer 4", match 53 → con el mínimo de 60 se descarta en la búsqueda
        const result = checkEligibility(offer({ title: "Software Engineer 4", description: "React, Node. Remote in the Americas." }), rules);
        expect(result.seniority).toBe("SENIOR");
        expect(result.minScore).toBe(60);
        expect(result.warnings).toContain("Senior");
        expect(result.summary).toBe("Remoto · Senior");
    });

    it("usa el nivel que informa el portal cuando el título no lo dice", () => {
        const result = checkEligibility(offer({ source: "himalayas", seniorityHint: "SEMI_SENIOR" }), rules);
        expect(result.seniority).toBe("SEMI_SENIOR");
        expect(result.summary).toBe("Remoto · Semi Senior");
    });
});

describe("región, sueldo y preferencias", () => {
    it("descarta las que en el título son para otra región", () => {
        expect(checkEligibility(offer({ source: "himalayas", title: "Backend Engineer (Europe)" }), rules).blockers).toEqual(["Solo para Europe"]);
        expect(checkEligibility(offer({ source: "himalayas", title: "Full Stack Developer - US only" }), rules).blockers).toEqual(["Solo para US only"]);
        expect(checkEligibility(offer({ source: "himalayas", title: "Full Stack Developer - Remote LATAM" }), rules).blockers).toEqual([]);
    });

    it("descarta las que publican un sueldo por debajo del mínimo", () => {
        const withMinimum: EligibilityRules = { ...rules, minSalaryUsdMonthly: 2500 };
        expect(checkEligibility(offer({ source: "getonbrd", salaryUsdMonthly: 1200, salaryMaxUsdMonthly: 2000 }), withMinimum).blockers).toEqual([
            "Sueldo publicado por debajo de tu mínimo (2.000 USD/mes)",
        ]);
        expect(checkEligibility(offer({ source: "getonbrd", salaryUsdMonthly: 2000, salaryMaxUsdMonthly: 3000 }), withMinimum).blockers).toEqual([]);
        expect(checkEligibility(offer({ source: "getonbrd" }), withMinimum).blockers).toEqual([]);
    });

    it("con solo el máximo publicado, lo compara con tu mínimo y lo muestra como tope", () => {
        const withMinimum: EligibilityRules = { ...rules, minSalaryUsdMonthly: 2500 };
        expect(checkEligibility(offer({ source: "remoteok", salaryMaxUsdMonthly: 2000 }), withMinimum).blockers).toEqual([
            "Sueldo publicado por debajo de tu mínimo (2.000 USD/mes)",
        ]);
        const result = checkEligibility(offer({ source: "remoteok", location: "LATAM", salaryMaxUsdMonthly: 7500 }), withMinimum);
        expect(result.blockers).toEqual([]);
        expect(result.summary).toBe("Remoto · hasta 7.500 USD/mes");
    });

    it("descarta las que dicen una frase que el usuario pidió evitar", () => {
        const avoiding: EligibilityRules = { ...rules, avoidPhrases: ["time tracker", "Hubstaff"] };
        expect(checkEligibility(offer({ description: "React, Node. We use a time tracker during work hours." }), avoiding).blockers).toEqual(["Evitás: time tracker"]);
        expect(checkEligibility(offer({ description: "React, Node." }), avoiding).blockers).toEqual([]);
    });

    it("una frase a evitar no coincide adentro de otra palabra", () => {
        const sap: EligibilityRules = { ...rules, avoidPhrases: ["sap"] };
        expect(checkEligibility(offer({ description: "Reply asap via WhatsApp. React and TypeScript." }), sap).blockers).toEqual([]);
        expect(checkEligibility(offer({ description: "React, Node. Experience with SAP is required." }), sap).blockers).toEqual(["Evitás: sap"]);
        expect(checkEligibility(offer({ title: "SAP/ABAP Developer" }), sap).blockers).toEqual(["Evitás: sap"]);

        const techs: EligibilityRules = { ...rules, avoidPhrases: ["java", "rust"] };
        expect(checkEligibility(offer({ description: "JavaScript and TypeScript. We trust our team." }), techs).blockers).toEqual([]);
        expect(checkEligibility(offer({ description: "Backend in Java, with Spring." }), techs).blockers).toEqual(["Evitás: java"]);
    });

    it("una frase corta ya guardada (las nuevas se frenan al guardar) sigue descartando como palabra entera", () => {
        const short: EligibilityRules = { ...rules, avoidPhrases: ["QA", "C#", "UX", "  ", "--"] };
        expect(checkEligibility(offer({ title: "QA Analyst", description: "Manual QA testing. React, Node." }), short).blockers).toEqual(["Evitás: QA"]);
        expect(checkEligibility(offer({ description: "Experience with C# and .NET. React, Node." }), short).blockers).toEqual(["Evitás: C#"]);
        // Como palabra entera: no adentro de otra ("aqua", "Linux"), y sin letras ni números no filtra
        expect(checkEligibility(offer({ description: "Aqua team on Linux. React, Node." }), short).blockers).toEqual([]);
        expect(mentionsPhrase("We use Go and Kubernetes", "go")).toBe(true);
        expect(mentionsPhrase("Google Cloud", "go")).toBe(false);
    });

    it("mentionsPhrase ignora mayúsculas, acentos y espacios de más, y respeta los signos de la frase", () => {
        expect(mentionsPhrase("Usamos un Time   Tracker todo el día", "time tracker")).toBe(true);
        expect(mentionsPhrase("Pasantía de verano", "pasantia")).toBe(true);
        expect(mentionsPhrase("Experience with C++ and Node.js", "c++")).toBe(true);
        expect(mentionsPhrase("Experience with Node.js", "node.js")).toBe(true);
        expect(mentionsPhrase("On call 24/7 (rotating)", "24/7")).toBe(true);
        expect(mentionsPhrase("Experience with nodexjs", "node.js")).toBe(false);
        expect(mentionsPhrase("Overtime trackers", "time tracker")).toBe(false);
        expect(mentionsPhrase("anything at all", "")).toBe(false);
    });

    it("isValidAvoidPhrase pide al menos tres caracteres y alguna letra o número", () => {
        expect(isValidAvoidPhrase("sap")).toBe(true);
        expect(isValidAvoidPhrase("c++")).toBe(true);
        expect(isValidAvoidPhrase("time tracker")).toBe(true);
        expect(isValidAvoidPhrase("go")).toBe(false);
        expect(isValidAvoidPhrase(" a ")).toBe(false);
        expect(isValidAvoidPhrase("...")).toBe(false);
    });

    it("avisa sin bloquear: modalidad sin indicar, horario de EE.UU., viajes", () => {
        expect(checkEligibility(offer({}), rules).warnings).toEqual(["modalidad sin indicar"]);
        expect(checkEligibility(offer({ source: "remotive", description: "Remote, EST hours. Travel required quarterly to Austin." }), rules).warnings).toEqual([
            "horario de EE.UU.",
            "menciona viajes",
        ]);
    });
});
