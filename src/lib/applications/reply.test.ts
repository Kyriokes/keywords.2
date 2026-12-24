import { describe, expect, it } from "vitest";
import { LIMITS } from "@/lib/validation";
import { REPLIES, SENT, SHORT_REPLIES } from "./fixtures/replies";
import { classifyReply, matchReply, summarizeReply, type ReplyKind } from "./reply";
import { stripQuoted } from "./replyText";

const matches = (text: string, sent: Parameters<typeof matchReply>[1] = SENT) =>
    matchReply(text, sent).map(({ id, confidence }) => (confidence === "HIGH" ? id : `${id}?`));

describe("los mails de ejemplo", () => {
    it("son al menos 30 y hay de todos los tipos", () => {
        expect(REPLIES.length).toBeGreaterThanOrEqual(30);
        expect(new Set(REPLIES.map(({ kind }) => kind)).size).toBe(6);
    });

    it.each(REPLIES)("$name → $kind", ({ text, kind }) => {
        expect(classifyReply(text).kind).toBe(kind);
    });

    it.each(REPLIES)("$name → $match", ({ text, match }) => {
        expect(matches(text)).toEqual(match);
    });

    it.each(SHORT_REPLIES)("%s: %s", (kind, text) => {
        expect(classifyReply(text).kind).toBe(kind);
    });

    it("la evidencia son frases textuales del mail, y sin tipo reconocido puede no haber", () => {
        const flat = (text: string) => text.replace(/\s+/g, " ");
        for (const { name, text, kind } of REPLIES) {
            const { evidence } = classifyReply(text);
            if (kind !== "UNKNOWN") expect(evidence.length, name).toBeGreaterThan(0);
            for (const sentence of evidence) expect(flat(text), name).toContain(sentence);
        }
    });
});

describe("classifyReply", () => {
    const kinds = (cases: [string, ReplyKind][]) => {
        for (const [text, kind] of cases) expect(classifyReply(text).kind, text).toBe(kind);
    };

    it("un rechazo que nombra la oferta no es una oferta", () => {
        kinds([
            ["We are unable to offer you the position.", "REJECTION"],
            ["Unfortunately we cannot offer you the role at this time.", "REJECTION"],
            ["En esta oportunidad no podemos ofrecerte el puesto.", "REJECTION"],
            ["We offered the position to another candidate.", "REJECTION"],
        ]);
    });

    it("lo que depende de que el perfil avance no cuenta", () => {
        kinds([
            ["Thank you for applying. If selected for an interview, we will contact you to schedule a call.", "RECEIPT"],
            ["Recibimos tu CV. Si tu perfil avanza, nos gustaría coordinar una entrevista.", "RECEIPT"],
            ["Recibimos tu CV. Coordinaremos una entrevista en caso de que tu perfil sea seleccionado.", "RECEIPT"],
            ["We received your application. Should your profile be a match, we'd like to invite you to an interview.", "RECEIPT"],
            ["Gracias por postularte. Si no te contactamos en dos semanas, tu postulación no fue seleccionada.", "RECEIPT"],
        ]);
    });

    it("un \"si\" de cortesía no le saca valor a la invitación", () => {
        kinds([
            ["Si te parece bien, coordinemos una llamada para el jueves.", "INTERVIEW"],
            ["If you are available, we would like to schedule an interview.", "INTERVIEW"],
            ["Si bien tu perfil es muy bueno, decidimos avanzar con otros candidatos.", "REJECTION"],
        ]);
    });

    it("mira las negaciones", () => {
        kinds([
            ["Esto no es un rechazo, seguimos en contacto.", "UNKNOWN"],
            ["This is not a rejection, we just need more time.", "UNKNOWN"],
            ["Por ahora no es necesario coordinar una entrevista.", "UNKNOWN"],
            ["We will not be scheduling an interview.", "REJECTION"],
            ["Todavía no avanzamos con la búsqueda, te escribo la semana que viene.", "UNKNOWN"],
            ["¿Por qué no coordinamos una llamada mañana?", "INTERVIEW"],
        ]);
    });

    it("con señales mezcladas gana el rechazo, después la oferta, la entrevista, el pedido y el acuse", () => {
        kinds([
            ["Gracias por postularte. Nos gustaría coordinar una entrevista. Antes, completá el formulario adjunto.", "INTERVIEW"],
            ["Queremos ofrecerte el puesto. ¿Coordinamos una llamada para verlo?", "OFFER"],
            ["Recibimos tu postulación. Completá el formulario adjunto.", "ACTION"],
            ["Ya coordinamos una entrevista con vos el mes pasado, pero decidimos avanzar con otros candidatos.", "REJECTION"],
        ]);
    });

    it("un rechazo que invita a hablar de otro puesto lo decide el usuario, con las dos frases a la vista", () => {
        const { kind, evidence } = classifyReply("Aunque no avanzaremos con este puesto, nos gustaría coordinar una charla por otro.");
        expect(kind).toBe("UNKNOWN");
        expect(evidence).toEqual(["Aunque no avanzaremos con este puesto, nos gustaría coordinar una charla por otro."]);
    });

    it("lo citado y el pie legal no deciden", () => {
        kinds([
            ["Hola Sergio, lo vemos y te digo.\n\nEl lun, 14 dic 2026 a las 9:30, Sergio (<s@correo.example>)\nescribió:\n> ¿Podemos coordinar una entrevista?", "UNKNOWN"],
            ["Lo vemos.\n\n-----Mensaje original-----\nLamentablemente no puedo coordinar una entrevista esta semana.", "UNKNOWN"],
            ["Lo vemos.\n\nEste mensaje es confidencial. Lamentamos informarte que no se puede reenviar.", "UNKNOWN"],
            // La respuesta puede venir debajo de lo citado
            ["On Mon, Dec 14, 2026 Sergio wrote:\n> Can we schedule a call?\n\nWe have decided not to move forward.", "REJECTION"],
        ]);
    });

    it("si todo el mail viene citado o reenviado, se lee igual", () => {
        kinds([
            ["> Hola Sergio,\n> Lamentamos informarte que la búsqueda fue cubierta.", "REJECTION"],
            ["---------- Forwarded message ---------\nDe: Acme <a@acme.example>\nDate: lun, 14 dic 2026\nSubject: Entrevista\n\nNos gustaría coordinar una entrevista.", "INTERVIEW"],
        ]);
    });

    it("una frase cortada en varias líneas se reconoce entera", () => {
        kinds([["We wanted to let you know that after a long discussion we have decided not\nto move forward with your application.", "REJECTION"]]);
    });

    it("sin texto no reconoce nada", () => {
        for (const text of ["", "   \n ", "👍"]) expect(classifyReply(text)).toEqual({ kind: "UNKNOWN", evidence: [] });
    });
});

describe("stripQuoted", () => {
    it("deja el mensaje y el asunto, sin el hilo ni el pie legal", () => {
        const text = "De: Ana <ana@acme.example>\nAsunto: Novedades\n\nHola Sergio.\n\nEl lun, 14 dic 2026, Sergio escribió:\n\nHola Ana.";
        expect(stripQuoted(text)).toBe("De: Ana <ana@acme.example>\nAsunto: Novedades\n\nHola Sergio.");
    });

    it("no corta un párrafo del mensaje que dice \"este mail\" o \"confidencial\"", () => {
        const text = "Este mail es para contarte que quedaste afuera.\n\nEl proyecto es confidencial, por eso no te di detalles.";
        expect(stripQuoted(text)).toBe(text);
    });
});

describe("matchReply", () => {
    const acme = { id: "a", company: "Acme", jobTitle: "Backend Developer" };

    it("una sola postulación de esa empresa: HIGH, aunque no nombre el puesto", () => {
        expect(matches("Hola, te escribo de Acme.", [acme])).toEqual(["a"]);
    });

    it("dos de la misma empresa sin nombrar el puesto: las dos en LOW", () => {
        const sent = [acme, { id: "b", company: "ACME S.A.", jobTitle: "Frontend Developer" }];
        expect(matches("Lamentamos informarte que Acme cerró la búsqueda.", sent)).toEqual(["a?", "b?"]);
        expect(matches("Acme: novedades de Frontend Developer.", sent)).toEqual(["b", "a?"]);
        // Nombra los dos puestos: tampoco se sabe
        expect(matches("Acme: Frontend Developer y Backend Developer.", sent)).toEqual(["a?", "b?"]);
    });

    it("el título más largo no se confunde con uno que está adentro", () => {
        const sent = [acme, { id: "b", company: "Acme", jobTitle: "Senior Backend Developer" }];
        expect(matches("Acme, puesto Senior Backend Developer.", sent)).toEqual(["b", "a?"]);
        expect(matches("Acme, puesto Backend Developer.", sent)).toEqual(["a", "b?"]);
    });

    it("compara palabras completas, sin mayúsculas, acentos ni forma societaria", () => {
        const one = (company: string) => [{ id: "x", company, jobTitle: "Backend Developer" }];
        expect(matches("We store your metadata.", one("Meta"))).toEqual([]);
        expect(matches("Gracias por postularte a Meta.", one("Meta"))).toEqual(["x"]);
        expect(matches("gracias por postularte a uala", one("Ualá"))).toEqual(["x"]);
        expect(matches("Hola desde Mercado Azul.", one("MercadoAzul S.R.L."))).toEqual(["x"]);
        expect(matches("Hola desde MercadoAzul.", one("Mercado Azul"))).toEqual(["x"]);
        for (const company of ["Acme Argentina", "Acme S.A.", "Acme Inc", "Acme, LLC", "Acme Argentina SRL", "Acme S.A. (Argentina)"]) {
            expect(matches("Hola desde Acme.", one(company)), company).toEqual(["x"]);
        }
    });

    it("un nombre muy corto o de uso común necesita aparecer como nombre", () => {
        const one = (company: string) => [{ id: "x", company, jobTitle: "Backend Developer" }];
        expect(matches("This is a remote role with a remote team.", one("Remote"))).toEqual(["x?"]);
        expect(matches("Thanks for applying to Remote.", one("Remote"))).toEqual(["x"]);
        // La mayúscula del comienzo de la frase no dice nada
        expect(matches("Clear next steps are below.", one("Clear"))).toEqual(["x?"]);
        expect(matches("you can see it as a sign", one("AS"))).toEqual(["x?"]);
    });

    it("la marca del ATS no es la empresa", () => {
        const greenhouse = { id: "g", company: "Greenhouse", jobTitle: "Support Engineer" };
        const text = "Thank you for applying to Greenhouse!";
        expect(matches(text, [acme])).toEqual([]);
        expect(matches(text, [acme, greenhouse])).toEqual(["g?"]);
        expect(matches("Thank you for applying to Acme!\nPowered by Greenhouse", [acme, greenhouse])).toEqual(["a"]);
        // Ni el dominio del remitente
        expect(matches("From: no-reply@greenhouse-mail.io\n\nWe received your application.", [acme, greenhouse])).toEqual(["g?"]);
    });

    it("las direcciones y los links solos no dan seguridad", () => {
        expect(matches("De: Ana <ana@acme.example>\n\nHola Sergio, te llamo mañana.", [acme])).toEqual(["a?"]);
        expect(matches("Mirá https://jobs.example/acme/123", [acme])).toEqual([]);
        // Mi propia dirección no cuenta
        expect(matches("Para: Sergio <sergio@acme.example>\n\nHola Sergio.", [acme])).toEqual([]);
    });

    it("sin empresa cargada solo coincide por el puesto, en LOW", () => {
        const sent = [{ id: "n", company: null, jobTitle: "Analista Funcional" }];
        expect(matches("Hola, te escribo de Acme.", sent)).toEqual([]);
        expect(matches("Es por el puesto de analista funcional.", sent)).toEqual(["n?"]);
        // Un título de una sola palabra aparece en cualquier mail
        expect(matches("Hablé con otro developer.", [{ id: "d", company: null, jobTitle: "Developer" }])).toEqual([]);
    });

    it("dos empresas distintas en el mail: no se sabe cuál, salvo que nombre un puesto", () => {
        const sent = [acme, { id: "b", company: "Globex", jobTitle: "Data Engineer" }];
        expect(matches("Hola, Acme y Globex trabajan juntas.", sent)).toEqual(["a?", "b?"]);
        expect(matches("Globex te escribe por Data Engineer. Es parte del grupo Acme.", sent)).toEqual(["b", "a?"]);
    });

    it("el nombre de una empresa que está adentro de otra no cuenta", () => {
        const sent = [acme, { id: "b", company: "Acme Ventures", jobTitle: "Data Engineer" }];
        expect(matches("Hola desde Acme Ventures.", sent)).toEqual(["b"]);
    });

    it("lo que solo aparece en el hilo citado queda en LOW", () => {
        expect(matches("Lo vemos.\n\nEl lun, 14 dic 2026, Sergio escribió:\n> Hola equipo de Acme", [acme])).toEqual(["a?"]);
    });

    it("sin texto o sin postulaciones no hay nada", () => {
        expect(matchReply("", SENT)).toEqual([]);
        expect(matchReply("Hola desde Acme", [])).toEqual([]);
        expect(matches("Hola", [{ id: "x", company: "  ", jobTitle: "" }, { id: "y", company: "S.A.", jobTitle: "-" }])).toEqual([]);
    });
});

describe("summarizeReply", () => {
    it("usa las frases que hicieron reconocer el tipo", () => {
        const text = "Hola Sergio.\n\nTe cuento que la búsqueda fue cubierta. Saludos.";
        expect(summarizeReply(text, classifyReply(text).evidence)).toBe("Te cuento que la búsqueda fue cubierta.");
    });

    it("sin frases, el comienzo del mensaje sin encabezados ni lo citado", () => {
        const text = "De: Ana <ana@acme.example>\nAsunto: Hola\n\nHola Sergio,\nte llamo mañana.\n\n> ¿Hay novedades?";
        expect(summarizeReply(text, [])).toBe("Hola Sergio, te llamo mañana.");
    });

    it("nunca pasa del tope y no corta una palabra ni un emoji", () => {
        const words = summarizeReply("novedades ".repeat(200), []);
        expect(words.length).toBeLessThanOrEqual(LIMITS.followUpNote);
        expect(words).toMatch(/novedades…$/);
        const emojis = summarizeReply("x" + "🎉".repeat(600), []);
        expect(emojis.length).toBeLessThanOrEqual(LIMITS.followUpNote);
        expect(emojis.isWellFormed()).toBe(true);
        for (const { text } of REPLIES) expect(summarizeReply(text, classifyReply(text).evidence).length).toBeLessThanOrEqual(LIMITS.followUpNote);
    });
});

describe("con textos armados para colgarlo", () => {
    const pieces = [
        "a", " ", "\n", ">", ".", ",", "- ", "El ", "On ", "no ", "si ", "if ", "we ", "not to ", "not be ", "de: ", "De: a\n", "a@", "https://", "http://a.", "s.a.",
        "no vamos a ", "no podemos ", "decidimos avanzar con ", "coordinar ", "coordinar una ", "schedule a ", "like to ", "gracias por ", "complete the ", "si tu perfil ",
        "if you are ", "unfortunately ", "Este mensaje ", "this email ", "El lun, 14 dic Sergio\n", "Acme ", "Backend ", "Backend Developer ", "é", "🎉", "position ", "puesto ",
        "pleased to offer ", "te esperamos ", "te enviaremos ", "candidatos ", "after ", "completa ", "\u200b", "\r",
    ];
    // Muchas postulaciones, como las de alguien que lleva años
    const many = Array.from({ length: LIMITS.applicationsPerProfile }, (_, index) => ({ id: `${index}`, company: `Acme Backend ${index % 900}`, jobTitle: `Backend Developer ${index}` }));

    it.each(pieces.map((piece) => [JSON.stringify(piece), piece]))("%s repetido", (_, piece) => {
        const text = piece.repeat(Math.ceil(LIMITS.replyText / piece.length)).slice(0, LIMITS.replyText);
        // El mejor de tres: lo que importa es el costo, no lo que tarde la máquina en ese momento
        const best = (run: () => unknown) => Math.min(...[0, 1, 2].map(() => {
            const start = performance.now();
            run();
            return performance.now() - start;
        }));
        expect(best(() => classifyReply(text))).toBeLessThan(200);
        expect(best(() => matchReply(text, SENT))).toBeLessThan(200);
        expect(best(() => matchReply(text, many))).toBeLessThan(200);
        expect(best(() => summarizeReply(text, []))).toBeLessThan(200);
    });
});
