import { describe, expect, it } from "vitest";
import { LIMITS } from "@/lib/validation";
import { MEASURED_REPLIES } from "./fixtures/measuredReplies";
import { REPLIES, SENT, SHORT_REPLIES, TRICKY_REPLIES } from "./fixtures/replies";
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

    it.each(TRICKY_REPLIES.flatMap(({ allowed, texts }) => texts.map((text) => ({ text, allowed: [...allowed, "UNKNOWN"] }))))("$text → $allowed", ({ text, allowed }) => {
        expect(allowed).toContain(classifyReply(text).kind);
    });

    it.each(MEASURED_REPLIES)("medición independiente, $id: $kind o no saber", ({ kind, text }) => {
        expect([kind, "UNKNOWN"]).toContain(classifyReply(text).kind);
    });

    it("de la medición independiente reconoce al menos 66 de 70", () => {
        const missed = MEASURED_REPLIES.filter(({ kind, text }) => classifyReply(text).kind !== kind).map(({ id }) => id);
        expect(missed.length, missed.join(", ")).toBeLessThanOrEqual(4);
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

    it("con frases firmes de dos tipos no elige", () => {
        kinds([
            ["Gracias por postularte. Nos gustaría coordinar una entrevista. Antes, completá el formulario adjunto.", "UNKNOWN"],
            ["Queremos ofrecerte el puesto. Antes de cerrar, coordinemos una entrevista con el director.", "UNKNOWN"],
            ["Decidimos avanzar con otros candidatos. ¿Coordinamos una entrevista para el otro puesto?", "UNKNOWN"],
        ]);
    });

    it("lo que acompaña a la respuesta no la contradice", () => {
        kinds([
            ["Queremos ofrecerte el puesto. ¿Coordinamos una llamada para verlo?", "OFFER"],
            ["Queremos ofrecerte el puesto. Completá el formulario con tus datos.", "OFFER"],
            ["Ya coordinamos una entrevista con vos el mes pasado, pero decidimos avanzar con otros candidatos.", "REJECTION"],
            ["Decidimos avanzar con otros candidatos. ¿Querés que coordinemos una llamada para darte una devolución?", "REJECTION"],
            ["Recibimos tu postulación. Completá el formulario adjunto.", "ACTION"],
        ]);
    });

    it("lamentarse no alcanza para un rechazo, y un \"pero\" le saca firmeza a lo bueno", () => {
        kinds([
            ["Lamentablemente no tenemos buenas noticias.", "UNKNOWN"],
            ["Unfortunately I don't have an update yet.", "UNKNOWN"],
            ["Nos gustaría coordinar una entrevista. Sin embargo, la gerencia todavía no lo aprobó.", "UNKNOWN"],
            ["We'd like to offer you the position, although HR has concerns.", "UNKNOWN"],
            ["Nos gustaría coordinar una entrevista el martes, pero si no podés buscamos otro día.", "INTERVIEW"],
        ]);
    });

    it("un proceso que sigue no es un rechazo, aunque lo cierren para otros o se demore", () => {
        kinds([
            ["The application window for this position has now closed and our team is reviewing all applications.", "UNKNOWN"],
            ["La convocatoria ya está cerrada y estamos evaluando los perfiles.", "UNKNOWN"],
            ["No pudimos avanzar con el proceso en las últimas semanas. Retomamos en enero.", "UNKNOWN"],
            ["Para el puesto de Senior no quedaste seleccionada, pero te queremos para el de Semi Senior.", "UNKNOWN"],
            ["Please disregard the earlier email stating that you were not selected.", "UNKNOWN"],
            ["No hemos avanzado con el proceso por las fiestas. Apenas tenga novedades te aviso.", "UNKNOWN"],
            ["No hemos avanzado con el proceso.", "UNKNOWN"],
            ["The requisition has been closed to new applicants and we are reviewing yours.", "UNKNOWN"],
            // Sobre el usuario, sí
            ["Tu perfil no es el que buscamos para este puesto.", "REJECTION"],
            ["Decidimos avanzar con otra persona.", "REJECTION"],
            ["You were not selected for this role.", "REJECTION"],
            ["No vamos a avanzar con tu postulación.", "REJECTION"],
            ["Lamentamos informarte que no continuarás en el proceso.", "REJECTION"],
        ]);
    });

    it("un rechazo con la cortesía de siempre sigue siendo un rechazo", () => {
        const no = "Unfortunately, we have decided to move forward with other candidates.";
        kinds([
            [`Thank you for your participation in the process. ${no}`, "REJECTION"],
            ["Unfortunately you have not been selected to continue in the process.", "REJECTION"],
            [`${no} We will review your profile for future openings.`, "REJECTION"],
            ["Decidimos avanzar con otro candidato. Vamos a evaluar tu perfil para futuras búsquedas.", "REJECTION"],
            ["No fuiste seleccionada. Apenas tengamos algo que se ajuste a tu perfil te escribimos.", "REJECTION"],
            ["The team was impressed with your experience, and unfortunately we have decided to move forward with other candidates.", "REJECTION"],
            // La contradicción tiene que hablar del proceso de quien lo lee
            [`${no} You are still in the process for the Senior role.`, "UNKNOWN"],
            ["No quedaste seleccionada para Backend. Seguís en proceso para Data.", "UNKNOWN"],
            ["No fuiste seleccionada. Apenas tengamos novedades de la otra vacante te avisamos.", "UNKNOWN"],
            ["You were not selected for the Senior role. You have been selected for the Junior one.", "UNKNOWN"],
            ["We decided to go with someone with your background.", "UNKNOWN"],
        ]);
    });

    it("cerrar la recepción de postulaciones no es un rechazo; cubrir o cancelar el puesto, sí", () => {
        kinds([
            ["La convocatoria ya está cerrada. La semana próxima nos comunicamos con las personas que pasan a entrevista.", "UNKNOWN"],
            ["El viernes cerramos la convocatoria. Tenemos más de 200 CV para leer, así que te pido unos días.", "UNKNOWN"],
            ["The application period for this position has closed. The committee meets next week and you will be notified of the outcome by email.", "UNKNOWN"],
            ["Applications for this position are now closed.", "UNKNOWN"],
            ["La búsqueda ya está cerrada y el equipo está revisando los CV.", "UNKNOWN"],
            ["La búsqueda está cerrada para nuevos postulantes, vos ya estás adentro.", "UNKNOWN"],
            ["La búsqueda ya está cerrada.", "REJECTION"],
            ["The position has been closed.", "REJECTION"],
            ["La posición fue cubierta. Seguimos evaluando candidatos con más experiencia.", "REJECTION"],
            ["La convocatoria fue cancelada.", "REJECTION"],
        ]);
    });

    it("una demora no es un rechazo, tampoco en inglés", () => {
        kinds([
            ["We have not moved forward with the process because of the holidays. I'll get back to you in January.", "UNKNOWN"],
            ["We couldn't move forward with interviews last week because the manager was traveling. More news soon.", "UNKNOWN"],
            ["We could not move forward with the process last week.", "UNKNOWN"],
            ["We have not moved forward with your application.", "REJECTION"],
            ["Unfortunately, your application has not progressed further.", "REJECTION"],
            ["I wanted to let you know that we haven't moved forward this week.", "UNKNOWN"],
            ["We will not be moving forward with your application.", "REJECTION"],
            ["We are not moving forward at this time.", "REJECTION"],
            ["No continuaremos con tu proceso de selección.", "REJECTION"],
            ["Lamentablemente no podremos avanzar con tu proceso.", "REJECTION"],
            ["No seguiremos adelante con el proceso.", "REJECTION"],
        ]);
    });

    it("un rechazo es una decisión sobre quien lo lee, sin nada que diga que su proceso sigue", () => {
        kinds([
            // Una demora: un plazo, o una causa que pasa
            ["No pudimos avanzar con tu proceso por las fiestas. En enero te escribo.", "UNKNOWN"],
            ["Perdón la demora: no avanzamos con tu proceso porque Pablo está de vacaciones. La semana próxima te cuento.", "UNKNOWN"],
            ["No hemos podido avanzar con tu proceso debido a un tema interno. Te aviso cuando tenga novedades.", "UNKNOWN"],
            ["No continuaremos con el proceso durante enero por las vacaciones.", "UNKNOWN"],
            ["We have not moved forward with your application because of the holidays.", "UNKNOWN"],
            ["Perdón la demora en responder: no vamos a avanzar con tu postulación.", "REJECTION"],
            ["No vamos a avanzar con tu postulación, ¡felices fiestas!", "REJECTION"],
            // No para un puesto, sí para otro: en presente contradice, en futuro y sin decir cuál no
            ["La posición Senior fue cubierta, pero estamos evaluando tu perfil para la Semi Senior.", "UNKNOWN"],
            ["We've filled the Senior role, but we are reviewing your profile for the mid-level opening.", "UNKNOWN"],
            ["La posición fue cubierta, pero abrimos otra igual y tu perfil encaja.", "UNKNOWN"],
            ["La vacante está cerrada y vos seguís en el proceso.", "UNKNOWN"],
            ["Lamentamos informarte que no seguís en el proceso.", "REJECTION"],
            ["No fuiste seleccionada. Estamos revisando tu perfil para futuras búsquedas.", "REJECTION"],
        ]);
    });

    it("que el puesto cerró es un rechazo si se despiden, no si falta algo", () => {
        kinds([
            ["Te escribo para contarte que cerramos la búsqueda. Gracias por tu tiempo.", "REJECTION"],
            ["The position has been closed. Let's keep in touch!", "REJECTION"],
            ["The position is no longer accepting applications. Your application is with the hiring team.", "UNKNOWN"],
            ["The role is closed now. The panel is meeting on Friday to choose the finalists.", "UNKNOWN"],
            ["Estamos por cerrar la búsqueda y quiero que te vean antes del viernes.", "UNKNOWN"],
        ]);
    });

    it("no pasar de etapa es un rechazo, y el punto de \"Sr.\" no corta la oración", () => {
        kinds([
            ["You have not advanced in the selection process.", "REJECTION"],
            ["Your submission has not moved forward.", "REJECTION"],
            ["We have not been able to progress this application further.", "REJECTION"],
            ["Unfortunately, you have not progressed to the next stage.", "REJECTION"],
            ["Desarrollador Sr. ya fue cubierta", "REJECTION"],
            ["La búsqueda de Diseñadora Ssr. fue cancelada.", "REJECTION"],
        ]);
        expect(classifyReply("La posición de Desarrollador Sr. ya fue cubierta. Gracias.").evidence).toEqual(["La posición de Desarrollador Sr. ya fue cubierta."]);
    });

    it("una etapa que ya terminó, o el período de prueba, no le saca valor a la oferta", () => {
        kinds([
            ["Fuiste seleccionada para el puesto de Analista. El contrato incluye un período de prueba de tres meses.", "OFFER"],
            ["Hola Martina, terminada la etapa de entrevistas, fuiste seleccionada para el puesto de Analista.", "OFFER"],
            ["Hablé con el equipo y te quieren en el equipo.", "OFFER"],
            ["Te quieren en el equipo, falta la entrevista final.", "UNKNOWN"],
            ["Finalizada la primera etapa, fuiste seleccionada para el puesto de Analista. El jueves es la dinámica grupal.", "UNKNOWN"],
        ]);
    });

    it("no haber elegido a nadie todavía no es un rechazo", () => {
        kinds([
            ["We haven't selected anyone for the position. I should have news for you on Friday.", "UNKNOWN"],
            ["We haven't chosen a candidate for the role. The hiring manager is away and we expect to decide next week.", "UNKNOWN"],
            ["Finalists haven't been chosen. We expect to decide next week.", "UNKNOWN"],
            ["Todavía no elegimos a nadie.", "UNKNOWN"],
            ["No se eligió a los finalistas.", "UNKNOWN"],
            ["You haven't been selected for the role.", "REJECTION"],
            ["We haven't selected you for this role.", "REJECTION"],
        ]);
    });

    it("un plazo es una demora; \"por el momento\", según lo que sigue", () => {
        kinds([
            ["No vamos a poder avanzar con tu proceso antes de las fiestas. Te escribo en enero.", "UNKNOWN"],
            ["No vamos a poder continuar con tu proceso este mes. En febrero te escribo.", "UNKNOWN"],
            ["Por ahora no vamos a poder avanzar con tu proceso. Apenas aprueben el presupuesto te aviso.", "UNKNOWN"],
            ["We can't move forward with your application this month. I'll write to you in January.", "UNKNOWN"],
            ["We can't proceed with your application at the moment because the team is at an offsite. I'll update you on Monday.", "UNKNOWN"],
            ["Por el momento no avanzaremos con tu postulación. ¡Muchos éxitos!", "REJECTION"],
            ["We will not be moving forward at this time. We wish you the best.", "REJECTION"],
            ["Perdón la demora por las fiestas, no vamos a avanzar con tu postulación.", "REJECTION"],
        ]);
    });

    it("después de un rechazo, un \"pero\" que no es una cortesía puede ser otro puesto", () => {
        kinds([
            ["La posición fue cubierta, pero tenemos algo similar en otro equipo y quiero presentarte.", "UNKNOWN"],
            ["The role has been filled, but something similar just opened up on another team and I think you'd be great for it.", "UNKNOWN"],
            ["Para Ventas eligieron a otra persona, pero Germán te quiere sumar a Postventa.", "UNKNOWN"],
            ["Aunque no quedaste para Backend, el equipo de Data pidió tu CV.", "UNKNOWN"],
            ["Eligieron a otra persona, pero les encantó tu perfil para el equipo de Riesgos.", "UNKNOWN"],
            ["Eligieron a otra persona, pero nos encantó conocerte.", "REJECTION"],
            ["We have decided to go with another candidate, but it was a very close call.", "REJECTION"],
            ["La posición ya fue cubierta, pero guardamos tu CV para futuras búsquedas.", "REJECTION"],
        ]);
    });

    it("\"no avanzamos\" con lo que buscan es un rechazo, y quedar en la base de datos no es seguir", () => {
        kinds([
            ["Finalmente no avanzamos con tu perfil porque buscan alguien con más seniority.", "REJECTION"],
            ["Finalmente no avanzamos con tu candidatura. El cliente prefirió un perfil más técnico.", "REJECTION"],
            ["We have not moved forward with your application. The team was looking for more hands-on experience.", "REJECTION"],
            ["Unfortunately you were not selected. Your resume remains in our database for twelve months.", "REJECTION"],
            ["We also interviewed internal candidates and have decided to move forward with someone else.", "REJECTION"],
        ]);
    });

    it("nombrar la entrevista o el CV no alcanza: tiene que haber un día o un pedido", () => {
        kinds([
            ["La entrevista será el paso siguiente a la revisión de los CV.", "UNKNOWN"],
            ["La entrevista será el jueves a las 10.", "INTERVIEW"],
            ["La entrevista será el 14 de marzo.", "INTERVIEW"],
            ["You can create a profile, upload your resume and set up job preferences.", "UNKNOWN"],
            ["Please upload your resume and join our talent community.", "UNKNOWN"],
            ["Please log in and upload your resume and cover letter.", "ACTION"],
        ]);
    });

    it("quedar seleccionado para una etapa no es una oferta", () => {
        kinds([
            ["Fuiste seleccionada para el puesto de Analista de Marketing para participar de la entrevista grupal del jueves 12.", "UNKNOWN"],
            ["Quedaste seleccionado para el puesto de Analista, en la etapa de evaluaciones.", "UNKNOWN"],
            ["Fuiste seleccionada para el puesto de Analista. El jueves 12 a las 10 es la entrevista grupal.", "UNKNOWN"],
            ["Fuiste seleccionada para el puesto de Analista.", "OFFER"],
            ["Gracias por participar de la entrevista. Fuiste seleccionada para el puesto de Analista.", "OFFER"],
        ]);
    });

    it("frases de la segunda revisión", () => {
        kinds([
            ["The position you applied for, Customer Success Manager, has been filled.", "REJECTION"],
            ["The requisition for Business Analyst has been closed.", "REJECTION"],
            ["We are no longer considering applicants for this role.", "REJECTION"],
            ["We find that we do not have an appropriate position for you at this time.", "REJECTION"],
            ["En este momento no contamos con una vacante que se ajuste a tu perfil.", "REJECTION"],
            ["We'd like to extend an offer for the Product Designer role.", "OFFER"],
            ["Your offer letter from Stackbird is ready to sign.", "OFFER"],
            ["Great news - they want to hire you!", "OFFER"],
            ["La empresa te quiere en el equipo.", "OFFER"],
            ["Invitation: Interview - Martina López / Stackbird", "INTERVIEW"],
            ["La entrevista se realizará el martes 17 a las 10.", "INTERVIEW"],
            ["La entrevista con el cliente se pasó para el jueves a las 9:30.", "INTERVIEW"],
            ["Please log in and upload your resume and a cover letter.", "ACTION"],
            ["As discussed, attached is the take-home exercise.", "ACTION"],
            ["Recibimos tu postulación. Nuestro equipo la va a revisar.", "RECEIPT"],
            ["We received your application. You can check its status at any time.", "RECEIPT"],
        ]);
    });

    it("lo que cierra cualquier mail no pone nada en duda", () => {
        kinds([
            ["Te pedimos que completes la prueba técnica. ¡Éxitos!", "ACTION"],
            ["Please complete the online assessment. Good luck!", "ACTION"],
            ["Please complete the form. This mailbox is not monitored.", "ACTION"],
            ["We received your application. This mailbox is not monitored.", "RECEIPT"],
            ["Attached is the take-home exercise. It shouldn't take you more than 3 hours.", "ACTION"],
            ["We'd like to offer you the Designer role. Do not share this email.", "OFFER"],
            ["Decidimos avanzar con otro candidato. Me quedo con tu perfil para otras búsquedas.", "REJECTION"],
            ["Recibimos tu postulación.\n\nDarse de baja", "RECEIPT"],
            // Pero no tapan lo demás
            ["Me quedo con tu perfil para otra vacante: ¿te interesa? Decidimos avanzar con otro candidato.", "UNKNOWN"],
            ["La búsqueda fue dada de baja. ¿Coordinamos una entrevista?", "UNKNOWN"],
        ]);
    });

    it("un acuse tiene que ser solo eso", () => {
        kinds([
            ["Gracias por postularte.", "UNKNOWN"],
            ["Recibimos tu postulación. Te llamo mañana.", "UNKNOWN"],
            ["Recibimos tu postulación. Ya tomamos una decisión.", "UNKNOWN"],
            ["We received your application. The search is closed.", "UNKNOWN"],
            ["Hola, Sergio:\n\nRecibimos tu postulación y la vamos a revisar.\n\nSaludos,\nEquipo de Talento\nAcme", "RECEIPT"],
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

    it("del pie legal saca sus oraciones, no el resto del párrafo", () => {
        for (const [text, clean] of [
            ["As an equal opportunity employer we review everyone carefully. Unfortunately, we will not be moving forward.", "Unfortunately, we will not be moving forward."],
            ["Promovemos la igualdad de oportunidades. Lamentamos informarte que no fuiste seleccionado.", "Lamentamos informarte que no fuiste seleccionado."],
            ["This email is confidential and intended for the recipient. We have an update for you.", "We have an update for you."],
            ["Hola.\n\nEste mensaje es confidencial. Si no es el destinatario, elimínelo. Avise al remitente.", "Hola."],
        ]) expect(stripQuoted(text)).toBe(clean);
    });

    it("un emoji cortado no rompe nada, tampoco en un navegador viejo", () => {
        const native = String.prototype.toWellFormed;
        // @ts-expect-error: así está en los navegadores que no lo tienen
        delete String.prototype.toWellFormed;
        try {
            expect(stripQuoted("Hola \uD83C chau 🎉")).toBe("Hola \uFFFD chau 🎉");
        } finally {
            String.prototype.toWellFormed = native;
        }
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
        expect(matches("Novedades de Acme por Frontend Developer.", sent)).toEqual(["b", "a?"]);
        // Nombra los dos puestos: tampoco se sabe
        expect(matches("Novedades de Acme por Frontend Developer y Backend Developer.", sent)).toEqual(["a?", "b?"]);
    });

    it("el título más largo no se confunde con uno que está adentro", () => {
        const sent = [acme, { id: "b", company: "Acme", jobTitle: "Senior Backend Developer" }];
        expect(matches("Te escribo de Acme, puesto Senior Backend Developer.", sent)).toEqual(["b", "a?"]);
        expect(matches("Te escribo de Acme, puesto Backend Developer.", sent)).toEqual(["a", "b?"]);
    });

    it("compara palabras completas, sin acentos ni forma societaria", () => {
        const one = (company: string) => [{ id: "x", company, jobTitle: "Backend Developer" }];
        expect(matches("We store your metadata.", one("Meta"))).toEqual([]);
        expect(matches("Gracias por postularte a Meta.", one("Meta"))).toEqual(["x"]);
        expect(matches("Gracias por postularte a Uala", one("Ualá"))).toEqual(["x"]);
        expect(matches("Hola desde Mercado Azul.", one("MercadoAzul S.R.L."))).toEqual(["x"]);
        expect(matches("Hola desde MercadoAzul.", one("Mercado Azul"))).toEqual(["x"]);
        for (const company of ["Acme Argentina", "Acme S.A.", "Acme Inc", "Acme, LLC", "Acme Argentina SRL", "Acme S.A. (Argentina)"]) {
            expect(matches("Hola desde Acme.", one(company)), company).toEqual(["x"]);
        }
    });

    describe("una sola palabra puede no ser la empresa", () => {
        const one = (company: string) => [{ id: "x", company, jobTitle: "Backend Developer" }];

        it.each([
            ["en minúscula", "Meta", "La meta de nuestro equipo es crecer."],
            ["en minúscula", "Remote", "This is a remote role with a remote team."],
            ["en minúscula", "Claro", "Espero que te haya quedado claro, te queda claro cómo sigue?"],
            ["en minúscula", "Personal", "Queremos coordinar una entrevista personal con vos."],
            ["el área", "Personal", "Hola Sergio, lo vemos.\n\nMarta Ruiz\nJefa de Personal"],
            ["el área", "Personal", "Hola, soy Marta, del área de Personal."],
            ["en minúscula", "Despegar", "Queremos despegar el proyecto en enero."],
            ["en minúscula", "Acme", "gracias por postularte a acme"],
            ["al empezar la oración", "Claro", "Hola Sergio. Claro que sí, lo vemos mañana."],
            ["al empezar la oración", "Clear", "Clear next steps are below."],
            ["al empezar la oración", "Acme", "Hola Sergio.\nAcme te invita a una charla."],
            ["en un asunto con todas las mayúsculas", "Personal", "Asunto: Coordinación De Entrevista Personal\n\nHola."],
            ["en un texto en mayúsculas", "Meta", "Hola.\nLA META DE NUESTRO EQUIPO ES CRECER"],
        ])("%s: %s", (_, company, text) => {
            expect(matches(text, one(company))).toEqual(["x?"]);
        });

        it.each([
            ["Meta", "Gracias por postularte a Meta."],
            ["Remote", "Thanks for applying to Remote."],
            ["Acme", "Hola Sergio, lo vemos.\n\nSaludos,\nPaula\nAcme"],
            ["Acme", "Hola Sergio, lo vemos.\n\nPaula Ferrán\nRecursos Humanos | Acme"],
            ["Personal", "Una entrevista personal con el equipo de Personal."],
        ])("con mayúscula en el medio de una oración o en la firma, sí: %s", (company, text) => {
            expect(matches(text, one(company))).toEqual(["x"]);
        });
    });

    it("una plataforma necesita además el puesto", () => {
        const one = (company: string) => [{ id: "x", company, jobTitle: "Backend Developer" }];
        for (const [company, text] of [
            ["Microsoft", "Hola, nos vemos por Microsoft Teams."],
            ["Microsoft", "Backend Developer: nos vemos por Microsoft Teams."],
            ["GitHub", "¿Me pasás tu GitHub?"],
            ["Google", "Te mando el link de Google Meet."],
            ["Zoom", "La charla es por Zoom."],
            ["LinkedIn", "Vi tu perfil en LinkedIn."],
            ["LinkedIn", "Vi que te postulaste a Backend Developer en LinkedIn."],
            ["Indeed", "We found your resume on Indeed."],
            ["Indeed", "Te postulaste a Backend Developer en Indeed."],
            ["Notion", "Te comparto el documento en Notion."],
            ["Notion", "Thanks for applying to Notion."],
            ["Slack", "Sumate a nuestro canal de Slack."],
        ]) expect(matches(text, one(company)), text).toEqual(["x?"]);
        expect(matches("Thank you for applying to the Backend Developer role at GitHub.", one("GitHub"))).toEqual(["x"]);
        expect(matches("Gracias por tu postulación al puesto de Backend Developer en Google.", one("Google"))).toEqual(["x"]);
        expect(matches("Gracias por postularte a Backend Developer en Notion.", one("Notion"))).toEqual(["x"]);
    });

    it("donde trabajó el usuario, o un cliente, no es quien escribe", () => {
        const sent = [{ id: "g", company: "Globant", jobTitle: "Backend Developer" }];
        for (const text of [
            "Vimos tu experiencia en Globant y nos interesó.",
            "Trabajamos con clientes como Globant.",
            "Trabajamos con clientes como Umbral, Hooli y Globant.",
            "Vi que trabajaste en Globant.",
            "Your experience at Globant looks great.",
            "We have clients like Globant.",
            "Vi en tu CV que pasaste por Globant.",
            "Vimos que fuiste desarrolladora en Globant y nos interesó.",
        ]) expect(matches(text, sent), text).toEqual(["g?"]);
        for (const text of [
            "Gracias por tu interés en trabajar en Globant.",
            "Hola, no fuiste seleccionado en Globant esta vez.",
            "Gracias por dejar tu CV en Globant.",
            "Recibimos tu perfil en Globant.",
            "Gracias por haber pasado por Globant ayer para la entrevista.",
        ]) expect(matches(text, sent), text).toEqual(["g"]);
        // Si además escribe desde ahí, vale lo otro
        expect(matches("Soy Paula, de Globant. Vi tu experiencia en Globant.", sent)).toEqual(["g"]);
    });

    it("la empresa de una y el puesto de otra: no se sabe cuál es", () => {
        const sent = [acme, { id: "r", company: "Randstad", jobTitle: "Analista Contable" }];
        expect(matches("Hola, soy Ana de Randstad. Te escribo por la búsqueda de Backend Developer.", sent)).toEqual(["r?", "a?"]);
        // Si también nombra el suyo, sí
        expect(matches("Hola, soy Ana de Randstad, por Analista Contable. No es la de Backend Developer.", sent)[0]).toBe("r");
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
        expect(matches("Te escribo de Globex por Data Engineer. Es parte del grupo Acme.", sent)).toEqual(["b", "a?"]);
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
        "pleased to offer ", "te esperamos ", "te enviaremos ", "candidatos ", "after ", "completa ", "\u200b", "\r", "1. ", "ay. ", "but ", "si te parece ", "entrevista pero ",
        "sr. ", "apenas ", "te estamos ", "tu perfil ", "you are ", "no longer ", "position closed ", "no avanzamos con tu proceso ", "por las ", "terminada la etapa de ", "ano ", "your ",
        "gracias por la ", "la semana ", "have not moved forward ",
        "no quedaste. pero a b c d ", "aunque no quedaste, a b c. ", "por ahora ", "looking for a b c ",
    ];
    // Muchas postulaciones, como las de alguien que lleva años
    const many = Array.from({ length: LIMITS.applicationsPerProfile }, (_, index) => ({ id: `${index}`, company: `Acme Backend ${index % 900}`, jobTitle: `Backend Developer ${index}` }));

    it.each(pieces.map((piece) => [JSON.stringify(piece), piece]))("%s repetido", (_, piece) => {
        const text = piece.repeat(Math.ceil(LIMITS.replyText / piece.length)).slice(0, LIMITS.replyText);
        const half = text.slice(0, text.length / 2);
        const best = (run: () => unknown) => Math.min(...[0, 1, 2].map(() => {
            const start = performance.now();
            run();
            return performance.now() - start;
        }));
        const functions: Record<string, (mail: string) => unknown> = {
            classifyReply,
            "matchReply con pocas": (mail) => matchReply(mail, SENT),
            "matchReply con muchas": (mail) => matchReply(mail, many),
            summarizeReply: (mail) => summarizeReply(mail, []),
        };
        for (const [name, run] of Object.entries(functions)) {
            const full = best(() => run(text));
            // Rápido no hay nada que mirar, y ahí la proporción es puro ruido
            if (full < 200) continue;
            // Lento puede ser la máquina: lo que cuelga es que con el doble de texto tarde mucho más que el doble
            expect(full / best(() => run(half)), `${name}: ${Math.round(full)} ms`).toBeLessThan(3);
        }
    });
});
