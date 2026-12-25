import { describe, expect, it } from "vitest";
import { buildNotes, closedNote, publishedAgo, withMoreClosed } from "./summary";

const now = new Date("2026-10-20T15:00:00.000Z");

describe("publishedAgo", () => {
    it("cuenta los días desde la publicación", () => {
        expect(publishedAgo("2026-10-20T08:00:00.000Z", now)).toBe("publicada hoy");
        expect(publishedAgo("2026-10-19T08:00:00.000Z", now)).toBe("publicada ayer");
        expect(publishedAgo("2026-10-14T08:00:00.000Z", now)).toBe("publicada hace 6 días");
    });

    it("sin fecha o con una fecha ilegible no dice nada", () => {
        expect(publishedAgo(undefined, now)).toBeUndefined();
        expect(publishedAgo("ayer", now)).toBeUndefined();
    });
});

describe("buildNotes", () => {
    it("junta resumen, fecha, match, lo que falta y las advertencias", () => {
        expect(
            buildNotes(
                { summary: "Remoto · pide 3 años", publishedAt: "2026-10-18T08:00:00.000Z", score: 58, missing: ["Go", "Kafka", "Redis", "Kubernetes"], warnings: ["menciona viajes"] },
                now
            )
        ).toBe("Remoto · pide 3 años · publicada hace 2 días · match 58% · falta: Go, Kafka, Redis · menciona viajes");
    });

    it("lo deseable y lo que el aviso solo nombra van aparte, hasta 3 de cada clase, y dice cuántas más hay", () => {
        const input = {
            summary: "Remoto",
            score: 75,
            missing: ["Go"],
            missingUnrequired: { preferred: ["Kafka", "Redis", "Helm", "Rust"], other: ["Java", "PHP", "Perl", "Ruby", "Scala", "C#", "Kotlin"] },
            warnings: ["menciona viajes"],
        };
        expect(buildNotes(input, now)).toBe(
            "Remoto · match 75% · falta: Go · deseable: Kafka, Redis, Helm y 1 más · también nombra: Java, PHP, Perl y 4 más · menciona viajes"
        );
        expect(buildNotes({ ...input, missing: ["Go", "Lua", "Dart", "Zig", "Nim"], missingUnrequired: { preferred: [], other: ["Java"] }, warnings: [] }, now)).toBe(
            "Remoto · match 75% · falta: Go, Lua, Dart y 2 más · también nombra: Java"
        );
        expect(buildNotes({ ...input, missing: [], missingUnrequired: { preferred: [], other: [] }, warnings: [] }, now)).toBe("Remoto · match 75%");
    });

    it("sin extras queda como antes", () => {
        expect(buildNotes({ summary: "Remoto", score: 100, missing: [], warnings: [] }, now)).toBe("Remoto · match 100%");
        expect(buildNotes({ summary: "", score: 45, missing: [], warnings: [] }, now)).toBe("match 45%");
    });
});

describe("las cerradas en el resumen de la búsqueda", () => {
    it("se suman en una sola frase, al final", () => {
        const search = "4 ofertas revisadas, 2 nuevas en la cola.";
        expect(withMoreClosed(search, 0, 1)).toBe(`${search} 1 oferta que seguías ya no está publicada y se descartó.`);
        expect(withMoreClosed(search + closedNote(1), 1, 2)).toBe(`${search} 3 ofertas que seguías ya no están publicadas y se descartaron.`);
        expect(withMoreClosed(search + closedNote(3), 3, 0)).toBe(search + closedNote(3));
    });
});
