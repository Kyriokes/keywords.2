import { describe, expect, it } from "vitest";
import { isTechnologyCategory } from "@/lib/keywords/categories";
import { matchText, type AliasIndex } from "@/lib/keywords/core";
import { loadSeed } from "../../../prisma/dictionary/seed-data";
import bumeranDetail from "./fixtures/bumeran-detail.json";
import { CLOSING_LINES, REQUIREMENT_LINES } from "./fixtures/requirementLines";
import { REQUIREMENT_POSTINGS } from "./fixtures/requirementPostings";
import { htmlToText } from "./html";
import { requirementsSection, splitRequirements } from "./stack";

describe("requirementsSection", () => {
    it("devuelve lo que sigue al encabezado de requisitos", () => {
        const section = requirementsSection("About us: we build things.\n\nRequirements\n- 3+ years with Go\n- Kafka\n\nBenefits\n- Remote");
        expect(section.startsWith("Requirements")).toBe(true);
        expect(section).toContain("Kafka");
    });

    it("entiende los encabezados en castellano", () => {
        expect(requirementsSection("Sobre nosotros... Requisitos: Java, Spring Boot. Ofrecemos: OSDE.")).toContain("Spring Boot");
        expect(requirementsSection("Lo que buscamos: experiencia con PHP y Laravel.")).toContain("Laravel");
    });

    it("sin encabezado devuelve vacío", () => {
        expect(requirementsSection("We use React and Node. Apply now.")).toBe("");
    });

    it("corta la sección a un largo razonable", () => {
        const section = requirementsSection(`Requirements ${"x".repeat(5_000)}`);
        expect(section.length).toBe(1_500);
    });
});

// El diccionario de verdad, para comparar tecnologías y no pedazos de texto
const seed = loadSeed();
const index: AliasIndex = new Map(
    seed.flatMap((entry) => entry.aliases.map((alias) => [alias.aliasText, { keywordId: entry.name, exactText: alias.exactText }] as const))
);
const technologies = new Set(seed.filter((entry) => isTechnologyCategory(entry.category)).map((entry) => entry.name));
const techIn = (text: string) => Array.from(matchText(text, index).keys()).filter((name) => technologies.has(name));

/** Las tecnologías de cada lado. Una que está en los dos cuenta como obligatoria. */
function split(description: string) {
    const sections = splitRequirements(description);
    const required = techIn(sections.required).sort();
    return { required, preferred: techIn(sections.preferred).filter((name) => !required.includes(name)).sort() };
}

describe("splitRequirements", () => {
    it("separa Requirements de Nice to have, y termina en el encabezado que sigue", () => {
        const text = "About us\nWe love Rust.\n\nRequirements\n- React\n- Node.js\n\nNice to have\n- Docker\n\nBenefits\n- AWS training";
        expect(split(text)).toEqual({ required: ["Node.js", "React"], preferred: ["Docker"] });
    });

    it.each(["Deseables", "Se valora", "Plus", "Deseable:", "SE VALORARÁ:", "**Sumaría puntos**", "## Nice-to-have", "Conocimientos deseables", "No excluyente",
        "Nos encantaría que además", "Será un plus si contás con:", "What will set you apart", "Bonus points if you have:"])(
        'después de "Requisitos excluyentes", %j abre los deseables',
        (heading) => {
            expect(split(`Requisitos excluyentes\n• Java\n• SQL\n\n${heading}\n• Docker\n\nQué ofrecemos\n• Python`)).toEqual({
                required: ["Java", "SQL"],
                preferred: ["Docker"],
            });
        }
    );

    it.each([
        "Requisitos", "REQUISITOS:", "## Requisitos", "**Requisitos:**", "Requisitos excluyentes:", "¿Qué buscamos?", "Perfil buscado", "• **Requisitos**",
        "✅ Requisitos", "Requirements", "Minimum qualifications", "What you’ll need:", "What we're looking for", "Who you are", "Must have:", "Must-haves",
        "What you'll need to succeed", "Your experience includes:", "Para esta posición es importante que tengas:", "¿Qué esperamos de vos?",
    ])("%j es un encabezado de requisitos", (heading) => {
        expect(split(`Go y Rust\n\n${heading}\n- Java\n- SQL`)).toEqual({ required: ["Java", "SQL"], preferred: [] });
    });

    it.each(["Beneficios", "Qué ofrecemos", "Ofrecemos:", "About us", "**Benefits & perks**", "What we offer", "Sobre Acme", "Responsibilities:", "Our stack",
        "Who we are", "¿Por qué Acme?", "What's in it for you", "Se ofrece:", "Working conditions", "Proceso de selección"])(
        "%j cierra la sección",
        (heading) => {
            expect(split(`Requisitos\n- Java\n\n${heading}\n- Python`).required).toEqual(["Java"]);
        }
    );

    it.each([
        "Kafka is a plus", "Kafka is a plus.", "Kafka (nice to have)", "Nice to have: Kafka", "Kafka deseable", "Se valora experiencia en Kafka",
        "Kafka sumaría puntos", "Ideal si conocés Kafka", "Kafka (no excluyente)", "Kafka preferred but not required", "Kafka, not required",
        "Kafka no es excluyente", "Bonus points if you know Kafka",
    ])("adentro de los requisitos, %j es deseable", (line) => {
        expect(split(`Requirements\n- Java\n- ${line}\n- SQL\n`)).toEqual({ required: ["Java", "SQL"], preferred: ["Apache Kafka"] });
    });

    it.each(["Kafka (excluyente)", "Excluyente: Kafka", "Kafka is a must", "Must have Kafka", "Kafka required", "Kafka imprescindible"])(
        "adentro de los deseables, %j es obligatoria",
        (line) => {
            expect(split(`Deseables\n- Java\n- ${line}\n- SQL\n`)).toEqual({ required: ["Apache Kafka"], preferred: ["Java", "SQL"] });
        }
    );

    it("en un renglón con las dos cosas, cada tecnología queda de su lado", () => {
        const line = (text: string) => split(`Requisitos\n- ${text}`);
        expect(line("React required, Vue.js is a plus")).toEqual({ required: ["React"], preferred: ["Vue.js"] });
        expect(line("Experiencia en Java, se valora Kotlin")).toEqual({ required: ["Java"], preferred: ["Kotlin"] });
        expect(line("Java, SQL (Docker deseable)")).toEqual({ required: ["Java", "SQL"], preferred: ["Docker"] });
        expect(line("React (ideally Next.js), Node.js")).toEqual({ required: ["Node.js", "React"], preferred: ["Next.js"] });
        expect(line("Java (excluyente), Kotlin (deseable)")).toEqual({ required: ["Java"], preferred: ["Kotlin"] });
    });

    it.each<[string, string[]]>([
        ["React, TypeScript, GraphQL (nice to have)", ["GraphQL"]],
        ["Node.js, Express, MongoDB (deseable)", ["MongoDB"]],
        ["Java (excluyente), Spring Boot, Hibernate, Kafka (deseable)", ["Apache Kafka"]],
        ["Strong React and TypeScript skills, GraphQL is a plus", ["GraphQL"]],
        ["Java, Spring Boot y SQL, inglés deseable", []],
        ["Bachelor's degree preferred, 3+ years of Java and SQL", []],
        ["Título universitario no excluyente, experiencia en Java y SQL", []],
        ["Python and SQL - Docker is a plus", ["Docker"]],
        ["Experience building an asset management platform with Java and SQL", []],
        // La marca es de lo último, o de toda la lista si es plural y nada de antes se pide aparte
        ["Docker, Kubernetes and Terraform are a plus", ["Docker", "Kubernetes", "Terraform"]],
        ["Strong Java skills, Docker and Kubernetes are a plus", ["Docker", "Kubernetes"]],
        ["Java, SQL, conocimientos de Docker deseables", ["Docker"]],
        ["Java, SQL, certificaciones deseables", []],
        ["Experience with Kafka or RabbitMQ is a plus", ["Apache Kafka", "RabbitMQ"]],
        ["Java or Kotlin (preferred)", ["Kotlin"]],
        ["AWS (EC2, S3) deseable", ["AWS", "EC2", "S3"]],
        // Después de una marca, lo que sigue es de la sección
        ["Kafka is preferred but not required, Java and SQL", ["Apache Kafka"]],
        ["Docker is a plus for Java teams", ["Docker"]],
        ["Java, deseable Kafka, SQL", ["Apache Kafka"]],
        ["Se valora inglés, experiencia en Java y SQL", []],
        ["Java ideally with Spring Boot, SQL", ["Spring Boot"]],
        // Palabras que no marcan nada
        ["Python with optional typing", []],
        ["Our preferred language is Java", []],
        // Las que faltaban
        ["Java, bonus if you know Kafka", ["Apache Kafka"]],
        ["Kafka isn't required", ["Apache Kafka"]],
        ["Kafka, sin ser excluyente", ["Apache Kafka"]],
        ["Java, Kafka será valorado", ["Apache Kafka"]],
        ["Java; Kafka y Docker serán valorados", ["Apache Kafka", "Docker"]],
        ["Java, Kafka es valorado", ["Apache Kafka"]],
        ["Java, Kafka no es requisito", ["Apache Kafka"]],
        ["Java, Kafka will be valued", ["Apache Kafka"]],
        ["Java, Kafka welcome", ["Apache Kafka"]],
        ["Java, Kafka is also welcome", ["Apache Kafka"]],
        ["Java, no hace falta Kafka, SQL", ["Apache Kafka"]],
        ["Java, Kafka no hace falta", ["Apache Kafka"]],
        // Lo que no hace falta termina en la coma, y "welcome" también es un saludo
        ["No es requisito tener título, Java y SQL", []],
        ["Welcome to our Java team, SQL", []],
        // Una exigencia al principio de la oración no la anula una marca plural del final
        ["Must have Java and SQL, Docker and Kafka are nice to have", ["Docker", "Apache Kafka"]],
        ["Excluyente: Java y SQL, Docker y Kafka deseables", ["Docker", "Apache Kafka"]],
        ["Se requiere Java y SQL, Docker y Kafka deseables", ["Docker", "Apache Kafka"]],
        ["Must know Java and SQL, Docker and Kafka are a plus", ["Docker", "Apache Kafka"]],
        ["Deben manejar Java y SQL, Docker y Kafka deseables", ["Docker", "Apache Kafka"]],
        ["Imprescindible Java y SQL, Docker y Kafka deseables", ["Docker", "Apache Kafka"]],
        ["Required: Java and SQL, Docker and Kafka are optional", ["Docker", "Apache Kafka"]],
        ["Expert in Java and SQL, Docker and Kafka are a plus", ["Docker", "Apache Kafka"]],
        ["Must have Java and SQL and Docker are nice to have", ["Docker"]],
        ["Java, Spring Boot, Docker and Kubernetes are a plus", ["Java", "Spring Boot", "Docker", "Kubernetes"]],
        // Si lo de antes de la coma ya cerró su lista con "y", lo del final es otra
        ["Looking for Java and SQL, Docker and Kafka are a plus", ["Docker", "Apache Kafka"]],
        ["Buen nivel de Java y SQL, Docker y Kafka deseables", ["Docker", "Apache Kafka"]],
        ["Uso diario de Java, Spring Boot y SQL, Docker y Kafka deseables", ["Docker", "Apache Kafka"]],
        // "Los últimos" nunca es toda la lista
        ["Java, SQL, Docker y Kafka (los dos últimos deseables)", ["Docker", "Apache Kafka"]],
        ["Java, SQL, Docker y Kafka, los últimos dos deseables", ["Docker", "Apache Kafka"]],
        ["Java, SQL, Docker y Kafka (los últimos deseables)", []],
        ["Java and SQL (the last two are optional)", []],
        ["Java, SQL, Docker and Kafka (the last one is a plus)", ["Apache Kafka"]],
        // Dos pedidos en el último grupo: la marca es del segundo
        ["Conocimientos sólidos de React y TypeScript y conocimientos de GraphQL y Docker son deseables", ["GraphQL", "Docker"]],
    ])("en los requisitos, de %j solo es deseable %j", (line, preferred) => {
        const result = split(`Requisitos\n- ${line}`);
        expect(result.preferred).toEqual([...preferred].sort());
        // Lo demás no se pierde: sigue siendo de los requisitos
        expect(result.required).toEqual(techIn(line).filter((name) => !preferred.includes(name)).sort());
    });

    it.each(["Requisitos y deseables:", "Requirements and nice-to-haves", "Requirements / Nice to have", "Requirements & Preferred Skills", "Skills and nice to have", "Requisitos del equipo web y deseables:"])(
        "%j no tiene clase propia: vale la marca de cada renglón",
        (heading) => {
            expect(split(`${heading}\n- Java\n- SQL (excluyente)\n- Docker (deseable)`)).toEqual({ required: ["SQL"], preferred: ["Docker"] });
        }
    );

    it.each(["Requisitos deseables", "Preferred skills and experience", "Preferred Skills & Qualifications"])("%j sigue siendo de deseables", (heading) => {
        expect(split(`${heading}\n- Docker`)).toEqual({ required: [], preferred: ["Docker"] });
    });

    it.each(["Se requiere:", "Se requieren", "Se requiere experiencia en", "Stack requerido", "Stack requerido:"])("%j abre las obligatorias", (heading) => {
        expect(split(`Deseables\n- Docker\n\n${heading}\n- Java\n- SQL`)).toEqual({ required: ["Java", "SQL"], preferred: ["Docker"] });
    });

    it("una frase con Se requiere es obligatoria, y lo que viene después no se afirma", () => {
        expect(split("Se requiere experiencia en Java y SQL. Trabajamos con Go. Se valora Docker.")).toEqual({ required: ["Java", "SQL"], preferred: ["Docker"] });
        expect(split("Deseables\n- Docker\n\nSe requiere manejo de Java y SQL.\nUsamos Go")).toEqual({ required: ["Java", "SQL"], preferred: ["Docker"] });
    });

    it("Tech stack a secas no tiene clase", () => {
        expect(split("Tech stack:\n- Java\n- SQL")).toEqual({ required: [], preferred: [] });
        expect(split("Requisitos\n- Java\n\nTech stack\n- Go")).toEqual({ required: ["Java"], preferred: [] });
    });

    it.each(["Los candidatos deben manejar Java y SQL", "Debe conocer Java y SQL", "You must know Java, SQL", "Se requiere Java y SQL", "Must be proficient in Java and SQL", "Java y SQL son excluyentes"])(
        "en los deseables, %j es obligatorio",
        (line) => {
            expect(split(`Deseables\n- Docker\n- ${line}`)).toEqual({ required: ["Java", "SQL"], preferred: ["Docker"] });
        }
    );

    it.each(["Backend", "Tecnologías", "Lenguajes:", "Experiencia", "**Backend**", "Conocimientos de negocio:"])("después de los deseables, %j no sigue siendo deseable", (title) => {
        expect(split(`Deseables\n- Docker\n\n${title}\n- Java\n- SQL`).preferred).toEqual(["Docker"]);
        expect(split(`**Deseables**\n- Docker\n\n${title}\n- Java\n- SQL`).preferred).toEqual(["Docker"]);
    });

    it.each([
        ["You will need solid experience with Java and Spring Boot.", []],
        ["Buscamos alguien con experiencia en Java y Spring Boot.", []],
        ["Mínimo 3 años de experiencia en Java.", []],
        ["We're looking for a Java developer.", []],
        ["Our stack is Java and Kafka.", []],
        ["En Acme trabajamos con Java.", []],
        ["Java, Spring Boot y SQL en el día a día", []],
        // Con marca propia, vale la marca
        ["Trabajamos con Java y Kafka es un plus.", ["Apache Kafka"]],
    ])("una oración después de los deseables no sigue siendo deseable: %j", (sentence, own) => {
        const preferred = ["Docker", "Redis", ...own].sort();
        for (const text of [`Deseables\n- Docker\n- Redis\n\n${sentence}`, `Deseables\n- Docker\n- Redis\n${sentence}`, `Deseables\nDocker\nRedis\n\n${sentence}`]) {
            // El último caso, sin viñetas, solo se cierra con lo que se lee como oración
            if (!/^Deseables\n-/.test(text) && !sentence.endsWith(".")) continue;
            expect(split(text)).toEqual({ required: [], preferred });
        }
        expect(split(htmlToText(`<h3>Deseables</h3><ul><li>Docker</li><li>Redis</li></ul><p>${sentence}</p>`))).toEqual({ required: [], preferred });
    });

    it("una oración que cierra los deseables no afirma nada de lo que sigue", () => {
        expect(split("Deseables\n- Docker\n\nEl equipo usa:\n- Java").preferred).toEqual(["Docker"]);
        expect(split("Deseables\n- Docker\n\nTe vas a sumar a un equipo nuevo.\n- Java").preferred).toEqual(["Docker"]);
        expect(split("## Deseables\n- Docker\n\n**Buscamos a alguien que sepa Java**\n- Go").preferred).toEqual(["Docker"]);
        expect(split("Deseables\n- Docker\n\nEs excluyente saber Java.")).toEqual({ required: ["Java"], preferred: ["Docker"] });
    });

    it.each(["Desarrollo de APIs en Java para clientes de todo el mundo", "Role based in Madrid using Java daily", "El equipo programa en Java", "Java es fundamental"])(
        "en los deseables sin viñetas, %j se lee como una oración",
        (sentence) => {
            expect(split(`Deseables:\nDocker\nRedis\n${sentence}`)).toEqual({ required: [], preferred: ["Docker", "Redis"] });
        }
    );

    it("los ítems cortos sin viñeta y los que siguen en otro renglón son de los deseables", () => {
        expect(split("Deseables\nDocker\nKafka.\n\nConocimientos de Redis").preferred).toEqual(["Apache Kafka", "Docker", "Redis"]);
        expect(split("Deseables\n- Experiencia con Docker\n  y con Kafka\n- Redis").preferred).toEqual(["Apache Kafka", "Docker", "Redis"]);
        expect(split("Deseables: Docker. Kafka. Conocimientos de Redis.").preferred).toEqual(["Apache Kafka", "Docker", "Redis"]);
    });

    it("un subtítulo adentro de los deseables no los cierra", () => {
        expect(split("## Deseables\n### Backend\n- Go\n### Frontend\n- React").preferred).toEqual(["Go", "React"]);
        expect(split("Deseables\n\nBackend\n- Go").preferred).toEqual(["Go"]);
    });

    it("un Deseable con lo suyo en el renglón no se lleva los renglones que siguen", () => {
        expect(split("Requisitos:\nJava\nDeseable: Kafka\nSpring Boot")).toEqual({ required: ["Java", "Spring Boot"], preferred: ["Apache Kafka"] });
        expect(split("Requisitos:\n- Java\n\nNice to have: any of these\n- Kafka\n- Go")).toEqual({ required: ["Java"], preferred: ["Apache Kafka", "Go"] });
    });

    it.each([...REQUIREMENT_LINES, ...CLOSING_LINES].map((line) => [line.text, line] as const))("renglón para medir, %j", (_text, line) => {
        expect(split(line.text)).toEqual({ required: [...line.required].sort(), preferred: [...line.preferred].sort() });
    });

    it("lo que se pide sin experiencia, o cuando haga falta, no es una marca de obligatorio", () => {
        expect(split("Nice to have\n- Docker, no experience required\n- Python as required").required).toEqual([]);
    });

    it("las frases comunes que dicen must have o requirements no son encabezados", () => {
        for (const text of [
            "You will gather requirements and write Python.\nWe use Go.",
            "Must have skills are great, and our team uses Python every day.\nWe use Go.",
            "Los requisitos de los clientes se cargan en Jira.\nUsamos Go.",
            "Requirements gathering with Python\nWe use Go.",
        ]) {
            expect(splitRequirements(text), text).toEqual({ required: "", preferred: "" });
        }
    });

    it("sin encabezados, las dos quedan vacías aunque algo sume puntos", () => {
        expect(splitRequirements("Usamos React y Node.js. Docker es un plus.")).toEqual({ required: "", preferred: "" });
        expect(splitRequirements("")).toEqual({ required: "", preferred: "" });
    });

    it("un encabezado que mezcla las dos cosas no decide: solo cuentan los renglones marcados", () => {
        expect(split("Requisitos excluyentes y deseables\n- Java (excluyente)\n- SQL\n- Docker (deseable)")).toEqual({ required: ["Java"], preferred: ["Docker"] });
    });

    it("un título que no se reconoce cierra la sección si presenta otra lista, y un tema no", () => {
        expect(split("Requirements\n- Java\n\nThe extras\n- Python").required).toEqual(["Java"]);
        expect(split("Requirements\n- Java\n\nDatabases\n- SQL").required).toEqual(["Java", "SQL"]);
        expect(split("## Requirements\n### Core platform\n- Java\n## Core platform\n- SQL").required).toEqual(["Java"]);
    });

    it("un renglón de la lista partido en dos no es un título", () => {
        expect(split("Requirements\n- Experience with Java and\nSpring Boot\n- SQL").required).toEqual(["Java", "SQL", "Spring Boot"]);
    });

    it("dos renglones que no estaban juntos no arman una tecnología nueva", () => {
        expect(split("Requirements\n- React\n- Docker is a plus\n- Native speaker").required).toEqual(["React"]);
    });

    it("lee la descripción guardada de un aviso de Bumeran", () => {
        const { required, preferred } = splitRequirements(htmlToText(bumeranDetail.aviso.descripcion));
        expect(required).toContain("Experiencia previa en roles de ventas");
        expect(required).not.toContain("Resumen del Puesto");
        expect(preferred).toBe("");
    });

    it.each(REQUIREMENT_POSTINGS.map((posting) => [posting.name, posting] as const))("aviso inventado, %s", (_name, posting) => {
        expect(split(posting.text)).toEqual({ required: [...posting.required].sort(), preferred: [...posting.preferred].sort() });
    });

    it("con textos hostiles de 40.000 caracteres el tiempo crece con el largo, no con su cuadrado", () => {
        const pieces = [
            "Requirements\n", "\n", " ", ". ", "(", ")", ";", ":", "- ", "**", "#", "¿", "a", "plus ", "Kafka is a plus ", "no ", "not ", "required ",
            "deseable, ", "Nice to have: ", "se valora (", "Requisitos: a. ", "excluyente; deseable (", "e.g. ", "- \n", "What you ", "• Requisitos:\n",
            "x\n\n- a\n", "( deseable a", "; deseable a", "! A", "a - ",
        ];
        const best = (text: string) => Math.min(...[0, 1, 2].map(() => {
            const start = performance.now();
            splitRequirements(text);
            return performance.now() - start;
        }));
        for (const piece of pieces) {
            const text = `Requisitos\n- ${piece.repeat(Math.ceil(40_000 / piece.length))}`.slice(0, 40_000);
            const full = best(text);
            // Rápido no hay nada que mirar, y ahí la proporción es puro ruido
            if (full < 100) continue;
            expect(full / best(text.slice(0, 20_000)), `${JSON.stringify(piece)}: ${Math.round(full)} ms`).toBeLessThan(3);
        }
    });
});
