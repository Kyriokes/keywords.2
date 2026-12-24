import { expect, it } from "vitest";
import { LABELLED_REPLIES } from "./fixtures/labelledReplies";
import { MEASURED_REPLIES } from "./fixtures/measuredReplies";
import { REPLIES, SHORT_REPLIES, TRICKY_REPLIES } from "./fixtures/replies";
import { UNRECOGNISED } from "./fixtures/unrecognisedReplies";
import { classifyReply, type ReplyKind } from "./reply";

const start = (text: string) => text.replace(/\s+/g, " ").slice(0, 70);

/** Todos los textos que tienen un tipo esperado, con un nombre para encontrarlos. */
const ALL: { name: string; kinds: ReplyKind[]; text: string }[] = [
    ...REPLIES.map(({ name, kind, text }) => ({ name, kinds: [kind], text })),
    ...SHORT_REPLIES.map(([kind, text]) => ({ name: start(text), kinds: [kind], text })),
    ...TRICKY_REPLIES.flatMap(({ allowed, texts }) =>
        texts.map((text) => ({ name: start(text), kinds: allowed.length > 0 ? allowed : (["UNKNOWN"] as ReplyKind[]), text }))
    ),
    ...MEASURED_REPLIES.map(({ id, kind, text }) => ({ name: `medicion2-${id}`, kinds: [kind], text })),
    ...Object.entries(LABELLED_REPLIES).flatMap(([set, replies]) =>
        replies.map(({ id, kind, text }) => ({ name: id.startsWith(set) ? id : `${set}-${id}`, kinds: [kind], text }))
    ),
];

// Una regla que arregla un mail puede hacer perder otros: acá se ven todos juntos.
it("ningún texto con tipo esperado sale con otro, y no se pierde ninguno de los que se reconocían", () => {
    const known = new Set(UNRECOGNISED);
    const wrong: string[] = [];
    const lost: string[] = [];
    for (const { name, kinds, text } of ALL) {
        const { kind } = classifyReply(text);
        if (kinds.includes(kind)) continue;
        if (kind !== "UNKNOWN") wrong.push(`${name}: ${kinds.join("/")} → ${kind}`);
        else if (!known.has(name)) lost.push(name);
    }
    expect({ wrong, lost }).toEqual({ wrong: [], lost: [] });
});

it("la lista de los que no se reconocen está al día", () => {
    const unknown = ALL.filter(({ kinds, text }) => !kinds.includes("UNKNOWN") && classifyReply(text).kind === "UNKNOWN").map(({ name }) => name);
    expect(UNRECOGNISED.filter((name) => !unknown.includes(name))).toEqual([]);
    expect(new Set(ALL.map(({ name }) => name)).size).toBe(ALL.length);
});

// Error conocido de la medición de la ronda 4: hoy sale REJECTION. Cuando se arregle, este test avisa y el texto pasa a
// los fixtures.
it.fails("no para un puesto, pero otra persona de la empresa lo quiere para otro", () => {
    expect(classifyReply("Hola Ramiro! Te cuento que para la posición de Riesgos eligieron a alguien de adentro, pero tu CV le interesó al gerente de Auditoría y quiere que entres en esa búsqueda.").kind).toBe("UNKNOWN");
});
