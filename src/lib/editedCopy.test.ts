import { describe, expect, it } from "vitest";
import { edit, isEdited, markSaved, receive, startEdit } from "./editedCopy";

const same = (a: string, b: string) => a.trim() === b.trim();
const get = (state: ReturnType<typeof startEdit<string>>, incoming: string) => receive(state, incoming, same);

describe("receive", () => {
    it("sin nada tocado muestra lo que llega, aunque antes no hubiera nada", () => {
        expect(get(startEdit(""), "Nueva")).toMatchObject({ saved: "Nueva", value: "Nueva", isOutdated: false });
        expect(get(startEdit("Vieja"), "Nueva")).toMatchObject({ saved: "Nueva", value: "Nueva", isOutdated: false });
        expect(get(startEdit("Vieja"), "")).toMatchObject({ saved: "", value: "", isOutdated: false });
    });

    it("con algo tocado conserva lo del usuario y dice que lo guardado cambió", () => {
        const state = get({ ...startEdit("Vieja"), value: "Vieja, retocada" }, "Nueva");
        expect(state).toMatchObject({ saved: "Nueva", value: "Vieja, retocada", isOutdated: true });
        expect(isEdited(state, same)).toBe(true);
        // Sigue avisando mientras no resuelva, también si llega lo mismo otra vez
        expect(get(state, "Nueva")).toBe(state);
        expect(get(state, "Otra más")).toMatchObject({ saved: "Otra más", isOutdated: true });
    });

    it("si llega lo mismo que ya tenía escrito no hay nada que avisar", () => {
        expect(get({ ...startEdit("Vieja"), value: "Nueva " }, "Nueva")).toMatchObject({ saved: "Nueva", isOutdated: false });
    });

    it("lo que guardó esta pantalla no es un cambio de otro lado, aunque haya seguido escribiendo", () => {
        const writing = edit(startEdit("Vieja"), "Mía y algo más", same);
        const kept = { saved: "Mía", value: "Mía y algo más", isOutdated: false };
        // La lista nueva puede llegar antes o después de la respuesta
        expect(markSaved(get(writing, "Mía"), "Mía")).toMatchObject(kept);
        expect(get(markSaved(writing, "Mía"), "Mía")).toMatchObject(kept);
    });

    it("una lista que todavía trae lo de antes de guardar no pisa lo guardado", () => {
        const state = markSaved(edit(startEdit("Vieja"), "Mía", same), "Mía");
        expect(get(state, "Vieja")).toBe(state);
    });

    it("después de guardar, un cambio de otro lado cuenta de nuevo, aunque vuelva a lo de antes", () => {
        const state = get(markSaved(edit(startEdit("Vieja"), "Mía", same), "Mía"), "Mía");
        expect(get(state, "Vieja")).toMatchObject({ saved: "Vieja", value: "Vieja", isOutdated: false });
    });
});

describe("edit", () => {
    it("el aviso se va si deja lo mismo que lo guardado, y no vuelve al seguir escribiendo", () => {
        const outdated = get(edit(startEdit("Vieja"), "Mía", same), "Nueva");
        expect(edit(outdated, "Mía 2", same).isOutdated).toBe(true);
        const same2 = edit(outdated, "Nueva", same);
        expect(same2.isOutdated).toBe(false);
        expect(edit(same2, "Nueva y más", same).isOutdated).toBe(false);
    });
});
