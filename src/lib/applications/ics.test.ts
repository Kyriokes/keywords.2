import { describe, expect, it } from "vitest";
import { LIMITS } from "@/lib/validation";
import { buildIcs, parseIcs } from "./ics";

const event = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", ...lines, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const START = "DTSTART;TZID=America/Argentina/Buenos_Aires:20270112T150000";

describe("parseIcs", () => {
    it("lee la fecha con su zona, la duración, el link y el título", () => {
        const text = event(START, "DTEND;TZID=America/Argentina/Buenos_Aires:20270112T154500", "SUMMARY:Entrevista técnica\\, ronda 2\\; Acme", "LOCATION:https://meet.google.com/abc-defg-hij");
        expect(parseIcs(text)).toEqual({
            startsAt: new Date("2027-01-12T18:00:00.000Z"),
            timeZone: "America/Argentina/Buenos_Aires",
            durationMinutes: 45,
            meetingUrl: "https://meet.google.com/abc-defg-hij",
            summary: "Entrevista técnica, ronda 2; Acme",
            allDay: false,
            cancelled: false,
            repeats: false,
            unknownZone: null,
        });
    });

    it("lee una fecha en UTC", () => {
        expect(parseIcs(event("DTSTART:20270112T180000Z", "DURATION:PT1H30M"))).toMatchObject({
            startsAt: new Date("2027-01-12T18:00:00.000Z"),
            timeZone: "UTC",
            durationMinutes: 90,
        });
    });

    it("une las líneas partidas, con espacio o con tabulación, y acepta saltos sin retorno de carro", () => {
        const text = event("DTSTART;TZID=America/Argentina/Bue\r\n nos_Aires:20270112T150000", "SUMMARY:Entrevista con el equi\r\n\tpo de datos");
        const expected = { timeZone: "America/Argentina/Buenos_Aires", summary: "Entrevista con el equipo de datos" };
        expect(parseIcs(text)).toMatchObject(expected);
        expect(parseIcs(`\uFEFF${text.replaceAll("\r\n", "\n")}`)).toMatchObject(expected);
    });

    it("sin zona no la inventa: la hora queda como la escribieron y hay que elegirla", () => {
        expect(parseIcs(event("DTSTART:20270112T150000", "DTEND:20270112T160000"))).toMatchObject({
            startsAt: new Date("2027-01-12T15:00:00.000Z"),
            timeZone: null,
            unknownZone: null,
            durationMinutes: 60,
        });
    });

    it.each([
        ["Argentina Standard Time", "America/Argentina/Buenos_Aires", "2027-01-12T18:00:00.000Z"],
        ["\"Eastern Standard Time\"", "America/New_York", "2027-01-12T20:00:00.000Z"],
        ["/freeassociation.sourceforge.net/America/New_York", "America/New_York", "2027-01-12T20:00:00.000Z"],
    ])("traduce la zona %s", (tzid, timeZone, startsAt) => {
        expect(parseIcs(event(`DTSTART;TZID=${tzid}:20270112T150000`))).toMatchObject({ timeZone, startsAt: new Date(startsAt), unknownZone: null });
    });

    it("una zona que no conoce obliga a elegir, y dice cuál era", () => {
        expect(parseIcs(event("DTSTART;TZID=Hora de Marte:20270112T150000"))).toMatchObject({
            startsAt: new Date("2027-01-12T15:00:00.000Z"),
            timeZone: null,
            unknownZone: "Hora de Marte",
        });
    });

    it("una de todo el día no tiene hora: hay que elegirla", () => {
        for (const start of ["DTSTART;VALUE=DATE:20270112", "DTSTART:20270112"]) {
            expect(parseIcs(event(start, "DTEND;VALUE=DATE:20270113"))).toMatchObject({
                startsAt: new Date("2027-01-12T00:00:00.000Z"),
                timeZone: null,
                allDay: true,
                durationMinutes: null,
            });
        }
    });

    it("avisa si es una cancelación, por el estado o por el método", () => {
        expect(parseIcs(event(START, "STATUS:CANCELLED"))?.cancelled).toBe(true);
        expect(parseIcs(event(START).replace("VERSION:2.0", "VERSION:2.0\r\nMETHOD:CANCEL"))?.cancelled).toBe(true);
        expect(parseIcs(event(START, "STATUS:CONFIRMED"))?.cancelled).toBe(false);
    });

    it("lee solo el primer evento, sin mezclar las alarmas ni la definición de la zona", () => {
        const text = [
            "BEGIN:VCALENDAR", "BEGIN:VTIMEZONE", "TZID:America/New_York", "BEGIN:STANDARD", "DTSTART:19671029T020000", "END:STANDARD", "END:VTIMEZONE",
            "BEGIN:VEVENT", START, "BEGIN:VALARM", "TRIGGER:-PT10M", "DURATION:PT5M", "SUMMARY:Alarma", "END:VALARM", "SUMMARY:La primera", "RRULE:FREQ=WEEKLY", "END:VEVENT",
            "BEGIN:VEVENT", "DTSTART:20280101T000000Z", "SUMMARY:La segunda", "END:VEVENT", "END:VCALENDAR",
        ].join("\r\n");
        expect(parseIcs(text)).toMatchObject({ startsAt: new Date("2027-01-12T18:00:00.000Z"), summary: "La primera", durationMinutes: null, repeats: true });
    });

    it.each([
        ["DTEND anterior al comienzo", "DTEND;TZID=America/Argentina/Buenos_Aires:20270112T140000"],
        ["más de un día", "DURATION:P3D"],
        ["ilegible", "DURATION:PT"],
    ])("una duración que no sirve queda sin cargar: %s", (_, line) => {
        expect(parseIcs(event(START, line))?.durationMinutes).toBeNull();
    });

    it("la duración se mide aunque el final venga en otra zona", () => {
        expect(parseIcs(event(START, "DTEND:20270112T190000Z"))?.durationMinutes).toBe(60);
        // Una zona desconocida contra una conocida no se puede restar
        expect(parseIcs(event(START, "DTEND;TZID=Hora de Marte:20270112T160000"))?.durationMinutes).toBeNull();
    });

    describe("el link de la reunión", () => {
        const url = (...lines: string[]) => parseIcs(event(START, ...lines))?.meetingUrl;

        it.each(["http://zoom.us/j/1", "javascript:alert(1)", "data:text/html,hola", "//zoom.us/j/1", "Oficina, piso 3"])("%s se descarta", (link) => {
            expect(url(`LOCATION:${link}`, `URL:${link}`)).toBeNull();
        });

        it("lo encuentra en el texto, sin la puntuación de alrededor", () => {
            expect(url("DESCRIPTION:Hola\\, entrá acá: https://acme.zoom.us/j/123?pwd=a1.\\nNos vemos")).toBe("https://acme.zoom.us/j/123?pwd=a1");
            expect(url("DESCRIPTION:<a href=\"https://teams.microsoft.com/l/meetup-join/1?a=1&amp;b=2\">Unirse</a>")).toBe("https://teams.microsoft.com/l/meetup-join/1?a=1&b=2");
        });

        it("prefiere el de la videollamada al de la página del evento", () => {
            expect(url("URL:https://calendly.com/events/1", "DESCRIPTION:https://meet.google.com/abc-defg-hij")).toBe("https://meet.google.com/abc-defg-hij");
            expect(url("URL:https://calendly.com/events/1")).toBe("https://calendly.com/events/1");
        });

        it("de la descripción solo toma videollamadas conocidas: lo demás puede ser cualquier link", () => {
            expect(url("DESCRIPTION:Mirá https://acme.example/baja y https://zoom.us.malo.example/j/1")).toBeNull();
        });
    });

    it.each([
        ["vacío", ""],
        ["otra cosa", "Hola, ¿cómo va?"],
        ["sin evento", "BEGIN:VCALENDAR\r\nEND:VCALENDAR"],
        ["sin comienzo", event("SUMMARY:Sin fecha")],
        ["una fecha que no existe", event("DTSTART:20270230T100000Z")],
        ["una hora que no existe", event("DTSTART:20270112T990000Z")],
        ["un año absurdo", event("DTSTART:00010112T100000Z")],
    ])("null con %s", (_, text) => expect(parseIcs(text)).toBeNull());

    it("un archivo de más de 100 KB no se lee", () => {
        expect(parseIcs(event(START, `DESCRIPTION:${"a".repeat(LIMITS.icsBytes)}`))).toBeNull();
        // Se cuentan bytes, no letras
        expect(parseIcs(event(START, `DESCRIPTION:${"ñ".repeat(LIMITS.icsBytes / 2)}`))).toBeNull();
    });

    it("el título ajeno queda en un renglón y con tope", () => {
        expect(parseIcs(event(START, "SUMMARY:Uno\\nDos\u0000\u202E tres"))?.summary).toBe("Uno Dos tres");
        expect(parseIcs(event(START, `SUMMARY:${"a".repeat(900)}`))?.summary).toHaveLength(LIMITS.title);
    });

    it.each(["https://".repeat(12_000), "<".repeat(99_000), "\\".repeat(99_000), "\r\n ".repeat(33_000), "\";".repeat(49_000), "BEGIN:VEVENT\r\n".repeat(7_000)])(
        "no se cuelga con texto hostil (%#)",
        (hostile) => {
            const started = performance.now();
            parseIcs(event(START, `DESCRIPTION:${hostile}`));
            parseIcs(event(START, `DESCRIPTION;X=${hostile}`));
            expect(performance.now() - started).toBeLessThan(1_000);
        }
    );
});

describe("buildIcs", () => {
    const NOW = new Date("2026-12-24T12:00:00.000Z");
    const interview = { id: "int-1", title: "Entrevista: Backend Developer en Acme", startsAt: new Date("2027-01-12T18:00:00.000Z"), durationMinutes: 45, meetingUrl: "https://meet.google.com/abc-defg-hij" };
    /** Las líneas ya unidas. */
    const lines = (ics: string) => ics.replaceAll("\r\n ", "").split("\r\n");

    it("arma un evento en UTC con recordatorio de una hora", () => {
        expect(lines(buildIcs(interview, NOW))).toEqual([
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//KeyWords//Entrevistas//ES",
            "CALSCALE:GREGORIAN",
            "METHOD:PUBLISH",
            "BEGIN:VEVENT",
            "UID:entrevista-int-1@keywords",
            "DTSTAMP:20261224T120000Z",
            "DTSTART:20270112T180000Z",
            "DTEND:20270112T184500Z",
            "SUMMARY:Entrevista: Backend Developer en Acme",
            "LOCATION:https://meet.google.com/abc-defg-hij",
            "URL:https://meet.google.com/abc-defg-hij",
            "BEGIN:VALARM",
            "ACTION:DISPLAY",
            "TRIGGER:-PT1H",
            "DESCRIPTION:Entrevista: Backend Developer en Acme",
            "END:VALARM",
            "END:VEVENT",
            "END:VCALENDAR",
            "",
        ]);
    });

    it("volver a bajarla la actualiza: mismo UID aunque cambie todo lo demás", () => {
        const uid = (ics: string) => lines(ics).find((line) => line.startsWith("UID:"));
        expect(uid(buildIcs({ ...interview, title: "Otra", startsAt: NOW }, NOW))).toBe(uid(buildIcs(interview, new Date("2026-12-25T00:00:00Z"))));
        expect(uid(buildIcs({ ...interview, id: "int-2" }, NOW))).not.toBe(uid(buildIcs(interview, NOW)));
    });

    it("escapa comas, puntos y comas, barras y saltos de línea: el título no puede agregar líneas", () => {
        const ics = buildIcs({ ...interview, title: "Uno, dos; tres\\cuatro\nATTENDEE:mailto:x@y.example\r\nFIN" }, NOW);
        expect(lines(ics)).toContain("SUMMARY:Uno\\, dos\\; tres\\\\cuatro\\nATTENDEE:mailto:x@y.example\\nFIN");
        expect(lines(ics).some((line) => line.startsWith("ATTENDEE"))).toBe(false);
    });

    it("parte las líneas en 75 octetos sin romper ninguna letra", () => {
        const title = "Ingeniería 👩‍💻 ñandú ".repeat(20).trim();
        const ics = buildIcs({ ...interview, title }, NOW);
        const encoder = new TextEncoder();
        for (const line of ics.split("\r\n")) {
            expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
            expect(line.isWellFormed()).toBe(true);
        }
        expect(ics.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
        expect(lines(ics)).toContain(`SUMMARY:${title}`);
    });

    it("sin link, o con uno que no es https, no lo pone", () => {
        for (const meetingUrl of [null, "http://zoom.us/j/1", "https://a.example/\r\nATTACH:x"]) {
            const ics = buildIcs({ ...interview, meetingUrl }, NOW);
            expect(ics).not.toContain("\r\nATTACH");
            if (meetingUrl !== null && meetingUrl.startsWith("https")) continue;
            expect(ics).not.toMatch(/URL|LOCATION/);
        }
    });

    it("lo que sale se puede volver a leer", () => {
        expect(parseIcs(buildIcs(interview, NOW))).toMatchObject({
            startsAt: interview.startsAt, durationMinutes: 45, meetingUrl: interview.meetingUrl, summary: interview.title,
        });
    });
});
