import { beforeEach, describe, expect, it, vi } from "vitest";
import { createUnsavedRegistry, type UnsavedKind, type UnsavedPlace, type UnsavedWork } from "./unsavedWork";

const ask = vi.fn<(question: { title: string }) => Promise<boolean>>();
const onLost = vi.fn<(work: UnsavedWork) => void>();
let registry: ReturnType<typeof createUnsavedRegistry>;

const work = (place: UnsavedPlace, applicationId: string, kind: UnsavedKind, text = "Texto"): UnsavedWork => ({ place, applicationId, name: "Acme", kind, text });
const titles = () => ask.mock.calls.map(([{ title }]) => title);

beforeEach(() => {
    vi.resetAllMocks();
    ask.mockResolvedValue(true);
    registry = createUnsavedRegistry({ ask, onLost });
});

describe("confirmLoss", () => {
    it("sin nada escrito, o si es de otra tarjeta o de otra lista, no pregunta", async () => {
        registry.track("1", null);
        registry.track("2", work("follow-up", "b", "draft"));
        registry.track("3", work("queue", "a", "interview"));
        expect(await registry.confirmLoss({ place: "follow-up", applicationIds: ["a"] })).toBe(true);
        expect(ask).not.toHaveBeenCalled();
    });

    it("pregunta por todo lo que hay en la tarjeta, y con un no se corta", async () => {
        registry.track("1", work("follow-up", "a", "reply"));
        registry.track("2", work("follow-up", "a", "draft"));
        const where = { place: "follow-up", applicationIds: ["a"] } as const;
        expect(await registry.confirmLoss(where)).toBe(true);
        expect(titles()).toEqual(["¿Seguir sin copiar lo que editaste?", "¿Seguir sin guardar el resumen?"]);
        ask.mockClear();
        ask.mockResolvedValue(false);
        expect(await registry.confirmLoss(where)).toBe(false);
        expect(ask).toHaveBeenCalledTimes(1);
    });

    it("la misma pregunta se hace una sola vez, aunque sean varias tarjetas", async () => {
        registry.track("1", work("queue", "a", "letter"));
        registry.track("2", work("queue", "b", "letter"));
        await registry.confirmLoss({ place: "queue", applicationIds: ["a", "b"] });
        expect(ask).toHaveBeenCalledTimes(1);
    });

    it("no pregunta por lo que se está guardando, y puede preguntar con otras palabras", async () => {
        registry.track("1", work("follow-up", "a", "interview"));
        registry.track("2", work("follow-up", "a", "draft"));
        await registry.confirmLoss({ place: "follow-up", applicationIds: ["a"] }, { except: "1", questions: { draft: { title: "¿Anotarlo?", description: "", confirmLabel: "" } } });
        expect(titles()).toEqual(["¿Anotarlo?"]);
    });
});

describe("leave", () => {
    const lost = work("queue", "a", "letter", "Mi carta");

    it("lo escrito que se va sin que nadie lo acepte se avisa; sin nada escrito, no", () => {
        registry.track("1", lost);
        registry.leave("1");
        registry.track("2", null);
        registry.leave("2");
        registry.leave("nunca");
        expect(onLost.mock.calls).toEqual([[lost]]);
    });

    it("si el usuario aceptó perderlo o lo canceló, no", async () => {
        registry.track("1", lost);
        await registry.confirmLoss({ place: "queue", applicationIds: ["a"] });
        registry.leave("1");
        registry.track("2", lost);
        registry.discard("2");
        registry.leave("2");
        expect(onLost).not.toHaveBeenCalled();
    });

    it("aceptar vale para ese texto y para ese cambio: si siguió escribiendo o llegó otra lista, se avisa", async () => {
        const where = { place: "queue", applicationIds: ["a"] } as const;
        registry.track("1", lost);
        await registry.confirmLoss(where);
        registry.track("1", { ...lost, text: "Mi carta, otra" });
        registry.leave("1");
        expect(onLost).toHaveBeenCalledTimes(1);
        registry.track("2", lost);
        await registry.confirmLoss(where);
        registry.track("2", { ...lost });
        registry.settle();
        registry.leave("2");
        expect(onLost).toHaveBeenCalledTimes(2);
    });

    it("si acepta una pregunta y a la otra dice que no, no aceptó ninguna", async () => {
        registry.track("1", work("follow-up", "a", "draft"));
        registry.track("2", work("follow-up", "a", "reply"));
        ask.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        await registry.confirmLoss({ place: "follow-up", applicationIds: ["a"] });
        registry.leave("1");
        expect(onLost).toHaveBeenCalledTimes(1);
    });

    it("lo que se está guardando no se pierde si la tarjeta se va antes de la respuesta, salvo que falle", () => {
        registry.track("1", lost);
        const saved = registry.saving("1");
        registry.leave("1");
        saved(true);
        expect(onLost).not.toHaveBeenCalled();

        registry.track("2", lost);
        const failed = registry.saving("2");
        registry.leave("2");
        expect(onLost).not.toHaveBeenCalled();
        failed(false);
        expect(onLost.mock.calls).toEqual([[lost]]);
    });

    it("si falla y la tarjeta sigue, el texto sigue contando; si se guardó, ya no", () => {
        registry.track("1", lost);
        registry.saving("1")(false);
        registry.leave("1");
        expect(onLost).toHaveBeenCalledTimes(1);
        registry.track("2", lost);
        registry.saving("2")(true);
        registry.leave("2");
        expect(onLost).toHaveBeenCalledTimes(1);
    });

    it("al salir de la página no avisa", () => {
        registry.track("1", lost);
        registry.track("2", lost);
        const failed = registry.saving("2");
        registry.setOpen(false);
        registry.leave("1");
        registry.leave("2");
        failed(false);
        expect(onLost).not.toHaveBeenCalled();
    });
});
