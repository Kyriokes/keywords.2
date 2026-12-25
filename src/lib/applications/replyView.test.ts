import { describe, expect, it } from "vitest";
import type { ReplyCandidate } from "./followUpQuery";
import { findByCompany, findCandidates, replyEffect, replyHeadline, replyOptions, savedReplyText } from "./replyView";

const candidate = (id: string, extra: Partial<ReplyCandidate> = {}): ReplyCandidate => ({
    id, jobTitle: "Backend Developer", company: "Acme", status: "APPLIED", appliedAt: "2026-12-13T12:00:00.000Z", ...extra,
});

describe("replyHeadline", () => {
    it("dice qué parece y de quién, sin afirmarlo", () => {
        expect(replyHeadline("REJECTION", candidate("a"))).toBe("Parece un rechazo de Acme (Backend Developer).");
        expect(replyHeadline("INTERVIEW", candidate("a", { company: null }))).toBe("Parece una invitación a una entrevista por Backend Developer.");
        expect(replyHeadline("ACTION", null)).toBe("Parece que te piden algo.");
        expect(replyHeadline("RECEIPT", candidate("a"))).toBe("Parece un acuse automático de Acme (Backend Developer).");
    });

    it("sin tipo reconocido lo dice, con la postulación si la encontró", () => {
        expect(replyHeadline("UNKNOWN", null)).toBe("No me doy cuenta de qué tipo de respuesta es.");
        expect(replyHeadline("UNKNOWN", candidate("a"))).toBe("Parece de Acme (Backend Developer), pero no me doy cuenta de qué tipo de respuesta es.");
    });
});

describe("replyEffect", () => {
    it("cuenta qué va a pasar antes de confirmar", () => {
        expect(replyEffect("REJECTION", candidate("a"))).toBe('Acme (Backend Developer) pasa a "Rechazada" y queda anotada la respuesta.');
        expect(replyEffect("INTERVIEW", candidate("a"))).toBe('Acme (Backend Developer) pasa a "Entrevista" y queda anotada la respuesta.');
        expect(replyEffect("INTERVIEW", candidate("a", { status: "INTERVIEW" }))).toBe("En Acme (Backend Developer) queda anotada la respuesta. El estado no cambia.");
        expect(replyEffect("OFFER", candidate("a"))).toBe("En Acme (Backend Developer) queda anotada la respuesta. El estado no cambia.");
        expect(replyEffect("OTHER", candidate("a", { status: "NO_RESPONSE", company: null }))).toBe('Backend Developer estaba en "Sin respuesta": se vuelve a abrir y queda anotada la respuesta.');
    });

    it("un acuse no cambia nada, sea de quien sea", () => {
        expect(replyEffect("RECEIPT", null)).toBe("Es un acuse automático: no cambia nada.");
    });

    it("dice qué falta elegir", () => {
        expect(replyEffect(null, null)).toBe("Elegí qué te contestaron y de qué postulación es.");
        expect(replyEffect(null, candidate("a"))).toBe("Elegí qué te contestaron.");
        expect(replyEffect("OFFER", null)).toBe("Elegí de qué postulación es.");
    });
});

describe("savedReplyText", () => {
    it("dice qué se anotó y de quién", () => {
        expect(savedReplyText("REJECTION", candidate("a"))).toBe("Anotaste un rechazo de Acme.");
        expect(savedReplyText("INTERVIEW", candidate("a"))).toBe("Anotaste una entrevista de Acme.");
        expect(savedReplyText("OFFER", candidate("a"))).toBe("Anotaste una oferta de Acme.");
        expect(savedReplyText("ACTION", candidate("a"))).toBe("Anotaste un pedido de Acme.");
        expect(savedReplyText("OTHER", candidate("a"))).toBe("Anotaste una respuesta de Acme.");
    });

    it("si ya había una igual, no dice que la anotó", () => {
        const repeated = { alreadySaved: true, canUndo: false };
        expect(savedReplyText("OFFER", candidate("a"), repeated)).toBe("Ya habías anotado una respuesta igual de Acme hace un momento.");
        expect(savedReplyText("OFFER", candidate("a", { company: null }), repeated)).toBe("Ya habías anotado una respuesta igual por Backend Developer hace un momento.");
    });

    it("si ofrece deshacer la que ya estaba, dice que es esa la que se borra", () => {
        expect(savedReplyText("OFFER", candidate("a"), { alreadySaved: true, canUndo: true })).toBe(
            "Ya habías anotado una respuesta igual de Acme hace un momento. Si la deshacés, se borra la que ya estaba."
        );
        expect(savedReplyText("OFFER", candidate("a"), { alreadySaved: false, canUndo: true })).toBe("Anotaste una oferta de Acme.");
    });

    it("no duplica el punto de una empresa que ya termina en uno", () => {
        expect(savedReplyText("OFFER", candidate("a", { company: "Globex S.A." }))).toBe("Anotaste una oferta de Globex S.A.");
    });

    it("sin empresa cargada nombra el puesto", () => {
        expect(savedReplyText("REJECTION", candidate("a", { company: null }))).toBe("Anotaste un rechazo por Backend Developer.");
    });
});

describe("replyOptions", () => {
    const all = [candidate("a"), candidate("b"), candidate("c")];

    it("elige solo la segura; las dudosas quedan para el usuario", () => {
        expect(replyOptions(all, [{ id: "b", confidence: "HIGH" }, { id: "a", confidence: "LOW" }], null)).toEqual({ options: [all[1], all[0]], selected: "b", conflict: null });
        expect(replyOptions(all, [{ id: "a", confidence: "LOW" }], null)).toEqual({ options: [all[0]], selected: null, conflict: null });
        expect(replyOptions(all, [], null)).toEqual({ options: [], selected: null, conflict: null });
    });

    it("desde una tarjeta queda elegida esa, y avisa si el mail parece de otra", () => {
        expect(replyOptions(all, [], all[2])).toEqual({ options: [all[2]], selected: "c", conflict: null });
        expect(replyOptions(all, [{ id: "a", confidence: "LOW" }, { id: "c", confidence: "LOW" }], all[2])).toEqual({ options: [all[2]], selected: "c", conflict: null });
        expect(replyOptions(all, [{ id: "a", confidence: "HIGH" }], all[2])).toEqual({ options: [all[2], all[0]], selected: "c", conflict: all[0] });
        expect(replyOptions(all, [{ id: "c", confidence: "HIGH" }, { id: "a", confidence: "LOW" }], all[2])).toEqual({ options: [all[2]], selected: "c", conflict: null });
    });
});

describe("findCandidates", () => {
    const all = [candidate("a", { company: "Ualá" }), candidate("b", { jobTitle: "Analista Funcional" }), candidate("c", { company: null })];
    const ids = (query: string) => findCandidates(all, query).map(({ id }) => id);

    it("busca por empresa y puesto, sin importar acentos, mayúsculas ni el orden", () => {
        expect(ids("uala")).toEqual(["a"]);
        expect(ids("funcional ACME")).toEqual(["b"]);
        expect(ids("  ")).toEqual(["a", "b", "c"]);
        expect(ids("backend dev")).toEqual(["a", "c"]);
        expect(ids("nada")).toEqual([]);
    });
});

describe("findByCompany", () => {
    const all = [
        candidate("a", { company: "Mercado Libre S.R.L." }),
        candidate("b", { company: "Ualá", jobTitle: "Analista Funcional" }),
        candidate("c", { company: null, jobTitle: "Desarrollador en Globex" }),
    ];
    const ids = (company: string, jobTitle?: string) => findByCompany(all, company, jobTitle).map(({ id }) => id);

    it("encuentra con parte del nombre, sin importar acentos, mayúsculas, espacios ni forma societaria", () => {
        expect(ids("mercadolibre")).toEqual(["a"]);
        expect(ids("MERCADO")).toEqual(["a"]);
        expect(ids("Uala SA")).toEqual(["b"]);
        expect(ids("nada")).toEqual([]);
        expect(ids(".")).toEqual([]);
    });

    it("no la busca en el puesto, salvo que no tenga empresa cargada", () => {
        expect(ids("analista")).toEqual([]);
        expect(ids("globex")).toEqual(["c"]);
    });

    it("con el puesto, tienen que estar los dos", () => {
        expect(ids("uala", "funcional")).toEqual(["b"]);
        expect(ids("uala", "backend")).toEqual([]);
    });
});
