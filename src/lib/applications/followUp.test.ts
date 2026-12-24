import { describe, expect, it } from "vitest";
import { CADENCE, CLOSE_AFTER_DAYS, URGENCIES, canCloseWithoutReply, followUpState } from "./followUp";

const DAY_MS = 24 * 60 * 60 * 1000;
const SENT = new Date("2026-11-02T10:00:00.000Z");
/** La fecha a `days` días (y `ms` de más) del envío. */
const day = (days: number, ms = 0) => new Date(SENT.getTime() + days * DAY_MS + ms);

type Event = { type: string; status: string | null; occurredAt: Date; approximate: boolean };
const followUp = (days: number): Event => ({ type: "FOLLOW_UP", status: null, occurredAt: day(days), approximate: false });
const reply = (days: number): Event => ({ type: "REPLY", status: null, occurredAt: day(days), approximate: false });
const statusEvent = (status: string, days: number, approximate = false): Event => ({ type: "STATUS", status, occurredAt: day(days), approximate });

const applied = (...events: Event[]) => ({ status: "APPLIED", appliedAt: SENT, events });
const interview = (...events: Event[]) => ({ status: "INTERVIEW", appliedAt: SENT, events });

/** Urgencia, seguimientos contados y vencimiento (en días desde el envío). */
const at = (app: Parameters<typeof followUpState>[0], days: number, ms = 0) => {
    const state = followUpState(app, day(days, ms));
    return state && [state.urgency, state.count, state.dueAt && (state.dueAt.getTime() - SENT.getTime()) / DAY_MS];
};

describe("sin respuesta de la empresa", () => {
    it("el primer seguimiento vence a los 7 días del envío", () => {
        expect(at(applied(), 0)).toEqual(["WAITING", 0, 7]);
        expect(at(applied(), 6)).toEqual(["WAITING", 0, 7]);
        expect(at(applied(), 7, -1)).toEqual(["WAITING", 0, 7]);
        expect(at(applied(), 7)).toEqual(["OVERDUE", 0, 7]);
    });

    it("sin ningún mensaje, a los 30 días del envío se enfría", () => {
        expect(at(applied(), 30, -1)).toEqual(["OVERDUE", 0, 7]);
        expect(at(applied(), 30)).toEqual(["COLD", 0, null]);
        expect(at(applied(), 200)).toEqual(["COLD", 0, null]);
    });

    it("con uno solo, a los 30 días de ese mensaje se enfría, aunque se haya mandado tarde", () => {
        expect(at(applied(followUp(9)), 39, -1)).toEqual(["OVERDUE", 1, 16]);
        expect(at(applied(followUp(9)), 39)).toEqual(["COLD", 1, null]);
        expect(at(applied(followUp(100)), 106)).toEqual(["WAITING", 1, 107]);
        expect(at(applied(followUp(100)), 130)).toEqual(["COLD", 1, null]);
    });

    it("el segundo vence a los 7 días del primero", () => {
        expect(at(applied(followUp(9)), 15)).toEqual(["WAITING", 1, 16]);
        expect(at(applied(followUp(9)), 16)).toEqual(["OVERDUE", 1, 16]);
    });

    it("con 2 enviados no queda ninguno por mandar, y 7 días más tarde se enfría", () => {
        const app = applied(followUp(7), followUp(14));
        expect(at(app, 20)).toEqual(["WAITING", 2, null]);
        expect(at(app, 21)).toEqual(["COLD", 2, null]);
        expect(at(applied(followUp(7), followUp(14), followUp(15)), 22)).toEqual(["COLD", 3, null]);
    });

    it("cuenta desde el último seguimiento aunque el historial venga desordenado", () => {
        expect(at(applied(followUp(14), followUp(7)), 20)).toEqual(["WAITING", 2, null]);
        expect(at(applied(followUp(14), followUp(7)), 21)).toEqual(["COLD", 2, null]);
    });
});

describe("con una respuesta de la empresa", () => {
    it("sin contestar es urgente desde el día siguiente", () => {
        expect(at(applied(reply(10)), 10)).toEqual(["WAITING", 0, 11]);
        expect(at(applied(reply(10)), 11)).toEqual(["URGENT", 0, 11]);
    });

    it("a los 14 días sin contestar deja de ser urgente, y a los 30 se enfría", () => {
        expect(at(applied(reply(10)), 24, -1)).toEqual(["URGENT", 0, 11]);
        expect(at(applied(reply(10)), 24)).toEqual(["OVERDUE", 0, 11]);
        expect(at(applied(reply(10)), 40, -1)).toEqual(["OVERDUE", 0, 11]);
        expect(at(applied(reply(10)), 40)).toEqual(["COLD", 0, null]);
    });

    it("los seguimientos anteriores a la respuesta no cuentan", () => {
        expect(at(applied(followUp(7), followUp(14), reply(20)), 21)).toEqual(["URGENT", 0, 21]);
    });

    it("contestada, el siguiente vence a los 3 días", () => {
        expect(at(applied(reply(10), followUp(11)), 13)).toEqual(["WAITING", 1, 14]);
        expect(at(applied(reply(10), followUp(11)), 14)).toEqual(["OVERDUE", 1, 14]);
    });

    it("contestada una vez, a los 30 días de ese mensaje se enfría, salvo que vuelvan a responder", () => {
        expect(at(applied(reply(10), followUp(11)), 41, -1)).toEqual(["OVERDUE", 1, 14]);
        expect(at(applied(reply(10), followUp(11)), 41)).toEqual(["COLD", 1, null]);
        expect(at(applied(reply(10), followUp(11), reply(40)), 41)).toEqual(["URGENT", 0, 41]);
    });

    it("con 2 enviados y 3 días más, se enfría", () => {
        const app = applied(reply(10), followUp(11), followUp(14));
        expect(at(app, 16)).toEqual(["WAITING", 2, null]);
        expect(at(app, 17)).toEqual(["COLD", 2, null]);
    });

    it("manda la última respuesta", () => {
        expect(at(applied(reply(3), followUp(4), reply(8)), 9)).toEqual(["URGENT", 0, 9]);
    });
});

describe("en entrevista", () => {
    const arrived = statusEvent("INTERVIEW", 10);

    it("el agradecimiento es urgente desde el día siguiente", () => {
        expect(at(interview(arrived), 10)).toEqual(["WAITING", 0, 11]);
        expect(at(interview(arrived), 11)).toEqual(["URGENT", 0, 11]);
    });

    it("el agradecimiento es urgente una semana, después está vencido y a los 30 días frío", () => {
        expect(at(interview(arrived), 11, -1)).toEqual(["WAITING", 0, 11]);
        expect(at(interview(arrived), 17, -1)).toEqual(["URGENT", 0, 11]);
        expect(at(interview(arrived), 17)).toEqual(["OVERDUE", 0, 11]);
        expect(at(interview(arrived), 40, -1)).toEqual(["OVERDUE", 0, 11]);
        expect(at(interview(arrived), 40)).toEqual(["COLD", 0, null]);
    });

    it("con fecha aproximada nunca es urgente", () => {
        const app = interview(statusEvent("INTERVIEW", 10, true));
        expect(at(app, 11, -1)).toEqual(["WAITING", 0, 11]);
        expect(at(app, 11)).toEqual(["OVERDUE", 0, 11]);
        expect(at(app, 40, -1)).toEqual(["OVERDUE", 0, 11]);
        expect(at(app, 40)).toEqual(["COLD", 0, null]);
    });

    it("una fecha aproximada reemplazada por una observada vuelve a ser urgente", () => {
        const app = interview(statusEvent("INTERVIEW", 10, true), statusEvent("INTERVIEW", 20));
        expect(at(app, 21)).toEqual(["URGENT", 0, 21]);
    });

    it.each([true, false])("una entrevista de hace meses está fría (fecha aproximada: %s)", (approximate) => {
        const app = {
            status: "INTERVIEW",
            appliedAt: new Date("2026-09-10T12:00:00.000Z"),
            events: [{ type: "STATUS", status: "INTERVIEW", occurredAt: new Date("2026-09-20T12:00:00.000Z"), approximate }],
        };
        expect(followUpState(app, new Date("2026-12-24T12:00:00.000Z"))).toMatchObject({ urgency: "COLD", count: 0, dueAt: null });
    });

    it("lo enviado antes de la entrevista no cuenta", () => {
        expect(at(interview(followUp(7), arrived), 11)).toEqual(["URGENT", 0, 11]);
    });

    it("después del agradecimiento, cada 7 días, y con 2 y 7 días más se enfría", () => {
        expect(at(interview(arrived, followUp(11)), 17)).toEqual(["WAITING", 1, 18]);
        expect(at(interview(arrived, followUp(11)), 18)).toEqual(["OVERDUE", 1, 18]);
        expect(at(interview(arrived, followUp(11), followUp(18)), 24)).toEqual(["WAITING", 2, null]);
        expect(at(interview(arrived, followUp(11), followUp(18)), 25)).toEqual(["COLD", 2, null]);
    });

    it("con un solo mensaje, a los 30 días de ese mensaje se enfría", () => {
        expect(at(interview(arrived, followUp(11)), 41, -1)).toEqual(["OVERDUE", 1, 18]);
        expect(at(interview(arrived, followUp(11)), 41)).toEqual(["COLD", 1, null]);
    });

    it("manda la última vez que llegó a entrevista", () => {
        const app = interview(arrived, followUp(11), statusEvent("REJECTED", 12), statusEvent("INTERVIEW", 20));
        expect(at(app, 21)).toEqual(["URGENT", 0, 21]);
    });

    it("una respuesta posterior a la entrevista se mide como respuesta", () => {
        expect(at(interview(arrived, followUp(11), reply(12)), 13)).toEqual(["URGENT", 0, 13]);
        expect(at(interview(arrived, reply(12), followUp(13)), 16)).toEqual(["OVERDUE", 1, 16]);
    });

    it("sin el evento de la entrevista, cuenta desde el envío y nunca es urgente", () => {
        expect(at(interview(), 1, -1)).toEqual(["WAITING", 0, 1]);
        expect(at(interview(), 1)).toEqual(["OVERDUE", 0, 1]);
        expect(at(interview(), 30, -1)).toEqual(["OVERDUE", 0, 1]);
        expect(at(interview(), 30)).toEqual(["COLD", 0, null]);
    });
});

describe("lo que no lleva seguimiento", () => {
    it.each(["REJECTED", "NO_RESPONSE", "SAVED", "READY", "APPROVED", "NEEDS_USER", "SKIPPED", "CUALQUIERA"])("%s", (status) => {
        expect(followUpState({ status, appliedAt: SENT, events: [] }, day(30))).toBeNull();
    });

    it("una sin fecha de envío", () => {
        for (const status of ["APPLIED", "INTERVIEW"]) {
            expect(followUpState({ status, appliedAt: null, events: [] }, day(30)), status).toBeNull();
        }
    });
});

describe("fechas", () => {
    it("cuenta períodos completos de 24 horas desde el envío", () => {
        expect(followUpState(applied(), day(7, -1))?.daysSinceApplied).toBe(6);
        expect(followUpState(applied(), day(7))?.daysSinceApplied).toBe(7);
    });

    it("un envío fechado más adelante en el día (12:00 UTC) son 0 días, no negativos", () => {
        expect(followUpState(applied(), day(0, -3 * 60 * 60 * 1000))).toMatchObject({ daysSinceApplied: 0, urgency: "WAITING" });
    });

    it("lo anterior al envío no cuenta", () => {
        expect(at(applied(followUp(-1), reply(-2)), 7)).toEqual(["OVERDUE", 0, 7]);
    });

    it("lo anotado el mismo día, antes de la hora del envío, sí cuenta", () => {
        // Un envío cargado a mano queda a las 12:00 UTC, aunque la respuesta se anote a la mañana
        const answered: Event = { type: "REPLY", status: null, occurredAt: new Date("2026-11-02T08:00:00.000Z"), approximate: false };
        expect(followUpState(applied(answered), day(1))).toMatchObject({ urgency: "URGENT" });
    });
});

describe("qué fue lo último que hizo la empresa", () => {
    const fact = (app: Parameters<typeof followUpState>[0], days: number) => {
        const state = followUpState(app, day(days));
        return state && [state.lastFact, state.daysSinceFact];
    };

    it("nada, una respuesta o la entrevista, con los días que pasaron", () => {
        expect(fact(applied(followUp(7)), 9)).toEqual([null, null]);
        expect(fact(applied(reply(10), followUp(11)), 15)).toEqual(["REPLY", 5]);
        expect(fact(interview(statusEvent("INTERVIEW", 10)), 13)).toEqual(["INTERVIEW", 3]);
        expect(fact(interview(statusEvent("INTERVIEW", 10), reply(12)), 13)).toEqual(["REPLY", 1]);
    });

    it("sin fecha observada de la entrevista no dice hace cuánto fue", () => {
        expect(fact(interview(), 13)).toEqual(["INTERVIEW", null]);
        expect(fact(interview(statusEvent("INTERVIEW", 10, true)), 13)).toEqual(["INTERVIEW", null]);
    });
});

describe("cerrar de a varias las que nadie contestó", () => {
    it("solo una enviada, con más de 60 días desde el último movimiento", () => {
        expect(CLOSE_AFTER_DAYS).toBe(60);
        expect(canCloseWithoutReply(applied(), day(60))).toBe(false);
        expect(canCloseWithoutReply(applied(), day(60, 1))).toBe(true);
    });

    it.each([
        ["un seguimiento", followUp(30)],
        ["una respuesta", reply(30)],
        ["una entrevista corregida", statusEvent("INTERVIEW", 30)],
    ])("%s cuenta como movimiento", (_, event) => {
        expect(canCloseWithoutReply(applied(event), day(90))).toBe(false);
        expect(canCloseWithoutReply(applied(event), day(90, 1))).toBe(true);
    });

    it("ninguna en otro estado ni sin fecha de envío", () => {
        for (const status of ["INTERVIEW", "REJECTED", "NO_RESPONSE", "SAVED", "READY"]) {
            expect(canCloseWithoutReply({ status, appliedAt: SENT, events: [] }, day(200)), status).toBe(false);
        }
        expect(canCloseWithoutReply({ status: "APPLIED", appliedAt: null, events: [] }, day(200))).toBe(false);
    });
});

it("las constantes dicen la cadencia, y las urgencias van de la que más apura a la que menos", () => {
    expect(CADENCE).toEqual({
        appliedFirst: 7, appliedNext: 7, appliedMax: 2, appliedCold: 30, replyFirst: 1, replyNext: 3, interviewThanks: 1,
        replyOverdue: 14, replyCold: 30, interviewOverdue: 7, interviewCold: 30, followUpCold: 30,
    });
    expect(URGENCIES).toEqual(["URGENT", "OVERDUE", "WAITING", "COLD"]);
});

describe("con la fecha de la entrevista cargada", () => {
    // Anotada el día 10; la entrevista es el 20 a las 15:00, distinta de la hora del envío
    const START = day(20, 5 * 60 * 60 * 1000);
    // Sin decir cuándo se cargó, después de todo lo que pasa en estos tests
    const loaded = (days: number, ms = 0, createdAt = day(1000)) => ({ startsAt: day(days, ms), createdAt });
    const withInterviews = (app: ReturnType<typeof interview>, ...interviews: { startsAt: Date; createdAt: Date }[]) => ({ ...app, interviews });
    const arrived = statusEvent("INTERVIEW", 10);
    const app = withInterviews(interview(arrived), { startsAt: START, createdAt: day(10) });
    const HOURS_5 = 5 * 60 * 60 * 1000;
    const due = 21 + 5 / 24;
    const rounded = (state: ReturnType<typeof at>) => state && [state[0], state[1], state[2] && Number((state[2] as number).toFixed(6))];

    it("antes de la entrevista espera, aunque la hayan anotado hace días", () => {
        expect(rounded(at(app, 11))).toEqual(["WAITING", 0, Number(due.toFixed(6))]);
        expect(rounded(at(app, 20, HOURS_5 - 1))).toEqual(["WAITING", 0, Number(due.toFixed(6))]);
        expect(followUpState(app, day(11))).toMatchObject({ lastFact: "INTERVIEW", daysSinceFact: null, interviewAt: START });
    });

    it("el agradecimiento toca un día después: urgente una semana, vencido hasta los 30 días y después frío", () => {
        const urgency = (days: number, ms = 0) => followUpState(app, day(days, HOURS_5 + ms))?.urgency;
        expect(urgency(20)).toBe("WAITING");
        expect(urgency(21, -1)).toBe("WAITING");
        expect(urgency(21)).toBe("URGENT");
        expect(urgency(27, -1)).toBe("URGENT");
        expect(urgency(27)).toBe("OVERDUE");
        expect(urgency(50, -1)).toBe("OVERDUE");
        expect(urgency(50)).toBe("COLD");
        expect(followUpState(app, day(22, HOURS_5))?.daysSinceFact).toBe(2);
    });

    it("manda la última, en cualquier orden", () => {
        expect(followUpState(withInterviews(interview(arrived), loaded(25), loaded(12)), day(20))).toMatchObject({ urgency: "WAITING", interviewAt: day(25) });
        expect(followUpState(withInterviews(interview(arrived), loaded(12), loaded(25)), day(26))).toMatchObject({ urgency: "URGENT", interviewAt: day(25) });
    });

    it("la fecha cargada reemplaza a una aproximada: es una fecha observada", () => {
        expect(at(withInterviews(interview(statusEvent("INTERVIEW", 10, true)), loaded(20)), 21)).toEqual(["URGENT", 0, 21]);
    });

    it("una que ya había pasado al cargarla cuenta desde que fue, no desde que se anotó", () => {
        expect(at(withInterviews(interview(statusEvent("INTERVIEW", 15)), loaded(12)), 15)).toEqual(["URGENT", 0, 13]);
    });

    it("una respuesta posterior sigue mandando; una anterior no", () => {
        const answered = withInterviews(interview(arrived, reply(22)), loaded(20));
        expect(at(answered, 23)).toEqual(["URGENT", 0, 23]);
        expect(followUpState(answered, day(23))).toMatchObject({ lastFact: "REPLY", interviewAt: null });
        expect(followUpState(withInterviews(interview(arrived, reply(15)), loaded(20)), day(17))).toMatchObject({ urgency: "WAITING", lastFact: "INTERVIEW" });
    });

    it("un seguimiento posterior cuenta y uno anterior a la entrevista no", () => {
        expect(at(withInterviews(interview(arrived, followUp(21)), loaded(20)), 27)).toEqual(["WAITING", 1, 28]);
        expect(at(withInterviews(interview(arrived, followUp(21)), loaded(20)), 28)).toEqual(["OVERDUE", 1, 28]);
        expect(at(withInterviews(interview(arrived, followUp(15)), loaded(20)), 21)).toEqual(["URGENT", 0, 21]);
    });

    it("si la volvieron a enviada, la entrevista cargada no cuenta: es como se corrige una por error", () => {
        const corrected = { ...applied(arrived, statusEvent("APPLIED", 11)), interviews: [loaded(12)] };
        expect(at(corrected, 13)).toEqual(["OVERDUE", 0, 7]);
        expect(followUpState(corrected, day(13))).toMatchObject({ lastFact: null, interviewAt: null });
    });

    describe("cuando vuelven a llamar", () => {
        // Entrevista el día 5, sin respuesta el 50 y otro llamado el 60
        const calls = [statusEvent("INTERVIEW", 3), statusEvent("NO_RESPONSE", 50), statusEvent("INTERVIEW", 60)];
        const old = loaded(5, 0, day(3));

        it("la entrevista de la vez anterior no tapa el llamado nuevo", () => {
            expect(followUpState(withInterviews(interview(...calls), old), day(60, 1))).toMatchObject({ urgency: "WAITING", interviewAt: null, daysSinceFact: 0 });
            expect(at(withInterviews(interview(...calls), old), 61)).toEqual(["URGENT", 0, 61]);
            expect(at(withInterviews(interview(...[...calls].reverse()), old), 61)).toEqual(["URGENT", 0, 61]);
        });

        it("una cargada después del llamado cuenta, aunque ya haya sido", () => {
            const app = withInterviews(interview(...calls), old, loaded(57, 0, day(60, 1)));
            expect(followUpState(app, day(60, 2))).toMatchObject({ urgency: "URGENT", interviewAt: day(57), daysSinceFact: 3 });
        });

        it("la que se cargó en el mismo paso cuenta, y la que se cargó antes para más adelante también", () => {
            expect(followUpState(withInterviews(interview(...calls), old, loaded(57, 0, day(60))), day(60))).toMatchObject({ interviewAt: day(57) });
            expect(followUpState(withInterviews(interview(...calls), loaded(70, 0, day(3))), day(60))).toMatchObject({ urgency: "WAITING", interviewAt: day(70) });
        });

        it("anotar otra vez la misma entrevista no es un llamado nuevo, ni un paso que no se observó", () => {
            const again = [statusEvent("INTERVIEW", 3), statusEvent("INTERVIEW", 10)];
            expect(followUpState(withInterviews(interview(...again), old), day(11))).toMatchObject({ interviewAt: day(5) });
            const rebuilt = [statusEvent("NO_RESPONSE", 8), statusEvent("INTERVIEW", 10, true)];
            expect(followUpState(withInterviews(interview(...rebuilt), old), day(11))).toMatchObject({ interviewAt: day(5) });
        });
    });

    it("sin ninguna cargada da lo mismo que antes", () => {
        for (const days of [10, 11, 17, 40]) expect(followUpState(withInterviews(interview(arrived)), day(days))).toEqual(followUpState(interview(arrived), day(days)));
        expect(followUpState(interview(arrived), day(12))).toMatchObject({ urgency: "URGENT", daysSinceFact: 2, interviewAt: null });
    });
});
