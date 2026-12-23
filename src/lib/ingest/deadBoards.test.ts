import { describe, expect, it } from "vitest";
import { DEAD_BOARD_MISSES, deadBoards } from "./deadBoards";
import { emptySourceStats, type SourceStats } from "./stats";

const ok = (): SourceStats => emptySourceStats();
const notFound = (): SourceStats => ({ ...emptySourceStats(), error: "404 Not Found", notFound: true });
const serverError = (): SourceStats => ({ ...emptySourceStats(), error: "500 Internal Server Error" });

/** Las corridas de una sola empresa, de la más nueva a la más vieja. */
const runs = (...stats: SourceStats[]) => stats.map((value) => ({ "lever:acme": value }));
const dead = (history: Record<string, SourceStats>[], following = ["lever:acme"]) => deadBoards(history, following);

describe("deadBoards", () => {
    it("tres 404 seguidos: está muerta", () => {
        expect(DEAD_BOARD_MISSES).toBe(3);
        expect(dead(runs(notFound(), notFound(), notFound()))).toEqual(["lever:acme"]);
    });

    it("con dos todavía no", () => {
        expect(dead(runs(notFound(), notFound()))).toEqual([]);
    });

    it("404, 500, 404, 404: el error del medio corta la racha", () => {
        expect(dead(runs(notFound(), serverError(), notFound(), notFound()))).toEqual([]);
    });

    it("una respuesta correcta en el medio reinicia la cuenta", () => {
        expect(dead(runs(notFound(), notFound(), ok(), notFound()))).toEqual([]);
        expect(dead(runs(ok(), notFound(), notFound(), notFound()))).toEqual([]);
    });

    it("el mensaje de error solo no alcanza: un timeout, un 403 o un 429 no son 'no existe'", () => {
        for (const error of ["The operation was aborted due to timeout", "403 Forbidden", "429 Too Many Requests", "404 en el texto"]) {
            const failed = { ...emptySourceStats(), error };
            expect(dead(runs(failed, failed, failed))).toEqual([]);
        }
    });

    it("una corrida que no consultó la empresa no cuenta ni reinicia", () => {
        const history: Record<string, SourceStats>[] = [...runs(notFound()), { remotive: ok() }, ...runs(notFound()), {}, ...runs(notFound())];
        expect(dead(history)).toEqual(["lever:acme"]);
    });

    it("compara sin mirar mayúsculas y devuelve la empresa como se la sigue", () => {
        expect(dead(runs(notFound(), notFound(), notFound()), ["lever:Acme", "lever:otra", "cualquier cosa"])).toEqual(["lever:Acme"]);
    });

    it("la de Europa y la de Estados Unidos son empresas distintas", () => {
        expect(dead(runs(notFound(), notFound(), notFound()), ["lever:acme@eu"])).toEqual([]);
    });
});
