import { describe, expect, it } from "vitest";
import {
    aliasKey,
    buildTextIndex,
    cleanToken,
    exactSpelling,
    matchText,
    plainTerm,
    textMentions,
    tokenizeText,
    type AliasIndex,
} from "./core";

function indexOf(entries: Array<[name: string, id: string, exactText?: string]>): AliasIndex {
    return new Map(entries.map(([name, keywordId, exactText]) => [aliasKey(name), { keywordId, exactText }]));
}

describe("aliasKey", () => {
    it("unifica mayúsculas, acentos y separadores", () => {
        expect(aliasKey("Node.js")).toBe("nodejs");
        expect(aliasKey("NodeJS")).toBe("nodejs");
        expect(aliasKey("node js")).toBe("nodejs");
        expect(aliasKey("Front-End")).toBe(aliasKey("front end"));
        expect(aliasKey("Aprendizaje Automático")).toBe(aliasKey("aprendizaje automatico"));
    });

    it("conserva los símbolos que distinguen lenguajes", () => {
        expect(aliasKey("C#")).toBe("c#");
        expect(aliasKey("C++")).toBe("c++");
        expect(aliasKey("C")).toBe("c");
        expect(new Set([aliasKey("C"), aliasKey("C#"), aliasKey("C++")]).size).toBe(3);
    });

    it("trata .NET distinto de la palabra net", () => {
        expect(aliasKey(".NET")).toBe("dotnet");
        expect(aliasKey("dotnet")).toBe("dotnet");
        expect(aliasKey("net")).toBe("net");
        expect(aliasKey("ASP.NET")).toBe("aspnet");
    });

    it("une CI/CD en una sola clave", () => {
        expect(aliasKey("CI/CD")).toBe("cicd");
        expect(aliasKey("ci cd")).toBe("cicd");
    });

    it("devuelve vacío si no hay nada reconocible", () => {
        expect(aliasKey("  ")).toBe("");
        expect(aliasKey("---")).toBe("");
    });
});

describe("tokenizeText", () => {
    it("conserva la escritura original y marca los cortes de frase", () => {
        const tokens = tokenizeText("React, Node.js. Python");
        expect(tokens.map((t) => t.raw)).toEqual(["React", "Node.js", "Python"]);
        expect(tokens.map((t) => t.breakBefore)).toEqual([false, true, true]);
    });

    it("no corta por barra ni por salto de línea", () => {
        const tokens = tokenizeText("CI/CD\nmachine\nlearning");
        expect(tokens.map((t) => t.breakBefore)).toEqual([false, false, false, false]);
    });
});

describe("matchText", () => {
    const index = indexOf([
        ["React", "react"],
        ["React Native", "react-native"],
        ["Node.js", "node"],
        ["SQL", "sql"],
        ["SQL Server", "sql-server"],
        ["Machine Learning", "ml"],
        ["aprendizaje automático", "ml"],
        ["C#", "csharp"],
        ["C++", "cpp"],
        [".NET", "dotnet"],
        ["CI/CD", "cicd"],
        ["Go", "go", "Go"],
        ["golang", "go"],
        ["R", "r", "R"],
    ]);

    const ids = (text: string) => Object.fromEntries(matchText(text, index));

    it("detecta variantes de escritura del mismo término", () => {
        expect(ids("NodeJS, node.js y Node JS")).toEqual({ node: 3 });
    });

    it("prefiere el alias más largo y no solapa", () => {
        expect(ids("Experiencia en React Native y React")).toEqual({ "react-native": 1, react: 1 });
        expect(ids("SQL Server y SQL")).toEqual({ "sql-server": 1, sql: 1 });
    });

    it("unifica español e inglés en la misma keyword", () => {
        expect(ids("Machine Learning / aprendizaje automático")).toEqual({ ml: 2 });
    });

    it("reconoce frases partidas por un salto de línea", () => {
        expect(ids("modelos de machine\nlearning en producción")).toEqual({ ml: 1 });
    });

    it("no une palabras separadas por coma o punto", () => {
        expect(ids("React, Native apps")).toEqual({ react: 1 });
        expect(ids("Uso SQL. Server propio")).toEqual({ sql: 1 });
    });

    it("distingue C, C# y C++ y reconoce .NET y CI/CD", () => {
        expect(ids("C#, C++, .NET y CI/CD")).toEqual({ csharp: 1, cpp: 1, dotnet: 1, cicd: 1 });
    });

    it("exige la capitalización exacta en alias ambiguos", () => {
        expect(ids("Backend en Go y análisis en R")).toEqual({ go: 1, r: 1 });
        expect(ids("let's go to market, r&d")).toEqual({});
        expect(ids("desarrollo en golang")).toEqual({ go: 1 });
    });

    it("no detecta términos dentro de otras palabras", () => {
        expect(ids("reactivos y reaccionar")).toEqual({});
    });
});

describe("alias exactos cortos: iniciales y siglas con &", () => {
    const index = indexOf([
        ["C", "c", "C"],
        ["C++", "cpp"],
        ["C#", "csharp"],
        ["R", "r", "R"],
        ["Go", "go", "Go"],
        [".NET", "dotnet"],
        ["Node.js", "node"],
    ]);
    const ids = (text: string) => Object.fromEntries(matchText(text, index));

    it("no toma la inicial de un nombre por un lenguaje", () => {
        expect(ids("Juan C. Pérez")).toEqual({});
        expect(ids("John R. Smith")).toEqual({});
        expect(ids("JUAN C. PÉREZ - Desarrollador")).toEqual({});
        expect(ids("María J. R. Gómez")).toEqual({});
    });

    it("no toma una sigla unida con & por un lenguaje", () => {
        expect(ids("R&D Engineer at Acme")).toEqual({});
        expect(ids("Equipo de R & D")).toEqual({});
        expect(ids("Seguros P&C")).toEqual({});
        expect(ids("Sección Q&R, área R&")).toEqual({});
    });

    it("sigue detectando C, R y Go donde son el lenguaje", () => {
        expect(ids("Lenguajes: C, C++, C#, Go, R, .NET y Node.js")).toEqual({
            c: 1, cpp: 1, csharp: 1, go: 1, r: 1, dotnet: 1, node: 1,
        });
        expect(ids("Programo en C. Python también.")).toEqual({ c: 1 });
        expect(ids("Backend en Go. Análisis en R.")).toEqual({ go: 1, r: 1 });
        expect(ids("Lenguajes: Java, C. Experiencia en bases de datos")).toEqual({ c: 1 });
        expect(ids("C/C++ y R/Python")).toEqual({ c: 1, cpp: 1, r: 1 });
        expect(ids("C & C++ developer")).toEqual({ c: 1, cpp: 1 });
        expect(ids("Juan C. Pérez. Programador C y R")).toEqual({ c: 1, r: 1 });
        // Una lista con un ítem por renglón no es un nombre con inicial
        expect(ids("Lenguajes\nC.\nPython\nR.\nSQL")).toEqual({ c: 1, r: 1 });
    });

    it("un & pegado a un nombre que no es una letra suelta no arma una sigla", () => {
        expect(ids("C&C++")).toEqual({ c: 1, cpp: 1 });
        expect(ids("Lenguajes: C&C++ y Go")).toEqual({ c: 1, cpp: 1, go: 1 });
        expect(ids("R&D")).toEqual({});
        expect(ids("Seguros P&C")).toEqual({});
        expect(ids("AT&T")).toEqual({});
    });

    it("C o R al cerrar una oración técnica siguen siendo el lenguaje", () => {
        expect(ids("Proficiency in Embedded C. Familiarity with RTOS")).toEqual({ c: 1 });
        expect(ids("Advanced R. Knowledge of SQL")).toEqual({ r: 1 });
        expect(ids("Sabe ANSI C. Trabaja en equipo")).toEqual({ c: 1 });
        expect(ids("Programador C. Junior")).toEqual({ c: 1 });
        expect(ids("Java C. Python")).toEqual({ c: 1 });
        // Los nombres con inicial siguen sin contar
        expect(ids("Juan C. Pérez")).toEqual({});
        expect(ids("JUAN C. PÉREZ - Desarrollador")).toEqual({});
        expect(ids("Contacto: Ana R. Gómez")).toEqual({});
    });
});

describe("textMentions", () => {
    const cv = buildTextIndex("Project Manager con foco en control de calidad. Uso Go y Power BI.");

    it("encuentra keywords de varias palabras como frase contigua", () => {
        expect(textMentions(cv, { aliasText: aliasKey("project manager") })).toBe(true);
        expect(textMentions(cv, { aliasText: aliasKey("Control de Calidad") })).toBe(true);
        expect(textMentions(cv, { aliasText: aliasKey("PowerBI") })).toBe(true);
    });

    it("no da por presente una frase si solo están sus palabras sueltas", () => {
        expect(textMentions(cv, { aliasText: aliasKey("manager de calidad") })).toBe(false);
        expect(textMentions(cv, { aliasText: aliasKey("calidad uso") })).toBe(false);
    });

    it("respeta la capitalización exacta", () => {
        expect(textMentions(cv, { aliasText: "go", exactText: "Go" })).toBe(true);
        expect(textMentions(cv, { aliasText: "r", exactText: "R" })).toBe(false);
    });

    it("no matchea una clave vacía", () => {
        expect(textMentions(cv, { aliasText: "" })).toBe(false);
    });

    it("no da por presente un lenguaje de una letra por una inicial o una sigla con &", () => {
        const header = buildTextIndex("Juan C. Pérez, R&D Engineer");
        expect(textMentions(header, { aliasText: "c", exactText: "C" })).toBe(false);
        expect(textMentions(header, { aliasText: "r", exactText: "R" })).toBe(false);

        const withSkills = buildTextIndex("Juan C. Pérez, R&D Engineer. Lenguajes: C, R");
        expect(textMentions(withSkills, { aliasText: "c", exactText: "C" })).toBe(true);
        expect(textMentions(withSkills, { aliasText: "r", exactText: "R" })).toBe(true);
    });
});

describe("cleanToken", () => {
    it("quita la puntuación de apertura y de cierre", () => {
        expect(cleanToken("(React.")).toBe("React");
        expect(cleanToken('"Node.js",')).toBe("Node.js");
        expect(cleanToken("C#")).toBe("C#");
        expect(cleanToken("etc...")).toBe("etc");
        expect(cleanToken("...")).toBe("");
    });

    it("es lineal con un token larguísimo de puntos", () => {
        const token = `a${".".repeat(200_000)}b`;
        const start = performance.now();
        expect(cleanToken(token)).toBe(token);
        expect(tokenizeText(`${token} ${".".repeat(200_000)}`).length).toBe(1);
        expect(performance.now() - start).toBeLessThan(500);
    });
});

describe("plainTerm", () => {
    it("quita emoji y símbolos que no son de un nombre técnico", () => {
        expect(plainTerm("Svelte 💩💩")).toBe("Svelte");
        expect(plainTerm("B U N 🖕🖕🖕")).toBe("B U N");
        expect(plainTerm("  React   (Hooks) ")).toBe("React Hooks");
        expect(plainTerm("<b>Deno</b>")).toBe("b Deno /b");
        expect(plainTerm("💩💩")).toBe("");
    });

    it("conserva letras con acento, números y los símbolos de nombres técnicos", () => {
        for (const term of ["C#", "C++", ".NET", "Node.js", "CI/CD", "ASP.NET Core", "T-SQL", "Diseño UX/UI", "Inglés avanzado", "Vue 3"]) {
            expect(plainTerm(term)).toBe(term);
        }
    });

    it("no cambia la clave de alias del término", () => {
        for (const term of ["Svelte 💩💩", "B U N 🖕🖕🖕", "React (Hooks)", "AT&T", "s.v.e.l.t.e", "Dénó", "C# / .NET", "«Kotlin»"]) {
            expect(aliasKey(plainTerm(term)), term).toBe(aliasKey(term));
        }
    });
});

describe("exactSpelling", () => {
    it("devuelve el nombre si es una sola palabra que en un texto se lee igual", () => {
        expect(exactSpelling("Go")).toBe("Go");
        expect(exactSpelling(" Make ")).toBe("Make");
        expect(exactSpelling("Node.js")).toBe("Node.js");
        expect(exactSpelling("C#")).toBe("C#");
    });

    it("devuelve null si no se puede exigir esa escritura", () => {
        expect(exactSpelling("REST API")).toBeNull();
        expect(exactSpelling(".NET")).toBeNull();
        expect(exactSpelling("(Make)")).toBeNull();
        expect(exactSpelling("  ")).toBeNull();
    });
});
