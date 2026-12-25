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

/** Lo que se pierde de "a" en "Para seguir". */
const A = [{ place: "follow-up", applicationIds: ["a"] }] as const;
const accept = async (...args: Parameters<typeof registry.confirmLoss>) => {
    const finish = await registry.confirmLoss(...args);
    if (!finish) throw new Error("No aceptó");
    return finish;
};

describe("confirmLoss", () => {
    it("sin nada escrito, o si es de otra tarjeta o de otra lista, no pregunta", async () => {
        registry.track("1", null);
        registry.track("2", work("follow-up", "b", "draft"));
        registry.track("3", work("queue", "a", "interview"));
        await accept(A);
        expect(ask).not.toHaveBeenCalled();
    });

    it("con una sola cosa la nombra, y con un no se corta", async () => {
        registry.track("1", work("follow-up", "a", "draft"));
        await accept(A);
        expect(titles()).toEqual(["¿Seguir sin copiar lo que editaste?"]);
        ask.mockResolvedValue(false);
        expect(await registry.confirmLoss(A)).toBeNull();
    });

    it("con varias cosas, y aunque estén en varias partes, hace una sola pregunta que las dice todas", async () => {
        registry.track("1", work("follow-up", "a", "reply"));
        registry.track("2", work("follow-up", "a", "draft"));
        registry.track("3", work("notice", "b", "interview"));
        await accept([...A, { place: "notice" }]);
        expect(ask).toHaveBeenCalledTimes(1);
        expect(ask.mock.calls[0][0]).toMatchObject({
            title: "¿Seguir sin guardar lo que escribiste?",
            description: "Se pierde el borrador del mensaje, la entrevista que estabas cargando y el resumen de la respuesta.",
        });
    });

    it("lo mismo en varias tarjetas se pregunta una sola vez", async () => {
        registry.track("1", work("queue", "a", "letter"));
        registry.track("2", work("queue", "b", "letter"));
        await accept([{ place: "queue", applicationIds: ["a", "b"] }]);
        expect(titles()).toEqual(["¿Seguir sin guardar la carta?"]);
    });

    it("no pregunta por lo que se está guardando, y puede preguntar con otras palabras", async () => {
        registry.track("1", work("follow-up", "a", "interview"));
        registry.track("2", work("follow-up", "a", "draft"));
        await accept(A, { except: "1", questions: { draft: { title: "¿Anotarlo?", description: "", confirmLabel: "" } } });
        expect(titles()).toEqual(["¿Anotarlo?"]);
    });
});

describe("leave", () => {
    const lost = work("follow-up", "a", "letter", "Mi carta");

    it("lo escrito que se va sin que nadie lo acepte se avisa; sin nada escrito, no", () => {
        registry.track("1", lost);
        registry.leave("1");
        registry.track("2", null);
        registry.leave("2");
        registry.leave("nunca");
        expect(onLost.mock.calls).toEqual([[lost]]);
    });

    it("el mail pegado se pregunta, pero no se devuelve", async () => {
        const mail = work("follow-up", "a", "mail");
        registry.track("1", mail);
        await accept(A);
        expect(titles()).toEqual(["¿Seguir sin usar el mail que pegaste?"]);
        registry.track("2", mail);
        registry.leave("2");
        expect(onLost).not.toHaveBeenCalled();
    });

    it("si lo canceló, no se avisa, aunque antes llegue otra lista", () => {
        registry.track("1", lost);
        registry.discard("1");
        registry.settle();
        registry.leave("1");
        expect(onLost).not.toHaveBeenCalled();
    });

    describe("después de aceptar perderlo", () => {
        const accepted = async () => {
            registry.track("1", lost);
            return accept(A);
        };

        it("la tarjeta se puede ir antes o después de la respuesta, sin aviso", async () => {
            const before = await accepted();
            registry.leave("1");
            before(true);
            (await accepted())(true);
            registry.leave("1");
            // Llegó una lista mientras tanto, y la acción todavía no terminó
            const during = await accepted();
            registry.settle();
            registry.leave("1");
            during(true);
            expect(onLost).not.toHaveBeenCalled();
        });

        it("si la acción falla, se olvida: se avisa si se va después, o si ya se había ido", async () => {
            (await accepted())(false);
            registry.leave("1");
            expect(onLost).toHaveBeenCalledTimes(1);
            const finish = await accepted();
            registry.leave("1");
            expect(onLost).toHaveBeenCalledTimes(1);
            finish(false);
            expect(onLost).toHaveBeenCalledTimes(2);
        });

        it("si la acción salió bien y el texto sigue ahí, vuelve a contar con la lista nueva, llegue antes o después", async () => {
            (await accepted())(true);
            registry.settle();
            registry.leave("1");
            expect(onLost).toHaveBeenCalledTimes(1);
            const finish = await accepted();
            registry.settle();
            finish(true);
            registry.leave("1");
            expect(onLost).toHaveBeenCalledTimes(2);
        });

        it("si siguió escribiendo, lo nuevo cuenta", async () => {
            const finish = await accepted();
            registry.track("1", { ...lost, text: "Mi carta, otra" });
            finish(true);
            registry.leave("1");
            expect(onLost).toHaveBeenCalledTimes(1);
        });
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
        const saved = registry.saving("2");
        registry.settle();
        saved(true);
        registry.leave("2");
        expect(onLost).toHaveBeenCalledTimes(1);
    });

    it("lo que escribió mientras se guardaba no se da por guardado", () => {
        registry.track("1", lost);
        const saved = registry.saving("1");
        registry.track("1", { ...lost, text: "Mi carta y algo más" });
        saved(true);
        registry.leave("1");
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
