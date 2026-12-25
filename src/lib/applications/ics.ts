// Leer la invitación de calendario de una entrevista y armar la que se baja. Puro. Qué mirar en una invitación (zonas
// de Outlook, dónde viene el link) sale de career-ops (ics-interview.mjs, plan-ics.mjs); el código es propio.
// Lo que trae un archivo es texto ajeno: se muestra como texto, y nada se guarda sin que el usuario lo confirme.
import { httpsLink, LIMITS } from "@/lib/validation";
import { isTimeZone, wallToInstant } from "@/lib/zonedTime";

export interface InterviewDraft {
    /** El instante. Con `timeZone` en null no se sabe cuál es: es la hora escrita leída como UTC. */
    startsAt: Date;
    /** Zona IANA; "UTC" si la hora vino en UTC; null si falta y hay que elegirla. */
    timeZone: string | null;
    durationMinutes: number | null;
    meetingUrl: string | null;
    summary: string | null;
}

export interface IcsEvent extends InterviewDraft {
    /** Es de todo el día: `startsAt` no trae hora y hay que elegirla. */
    allDay: boolean;
    /** La empresa canceló la entrevista. */
    cancelled: boolean;
    /** Se repite: solo se leyó la primera fecha. */
    repeats: boolean;
    /** El nombre de una zona que no se reconoció. */
    unknownZone: string | null;
}

export interface IcsInput {
    id: string;
    title: string;
    startsAt: Date;
    durationMinutes: number;
    meetingUrl: string | null;
}

/** Los nombres de Windows que más se ven en una invitación de Outlook, y los de UTC. */
const ZONE_ALIASES: Record<string, string> = {
    "argentina standard time": "America/Argentina/Buenos_Aires",
    "e. south america standard time": "America/Sao_Paulo",
    "montevideo standard time": "America/Montevideo",
    "pacific sa standard time": "America/Santiago",
    "paraguay standard time": "America/Asuncion",
    "sa pacific standard time": "America/Bogota",
    "sa western standard time": "America/La_Paz",
    "venezuela standard time": "America/Caracas",
    "central standard time (mexico)": "America/Mexico_City",
    "eastern standard time": "America/New_York",
    "central standard time": "America/Chicago",
    "mountain standard time": "America/Denver",
    "pacific standard time": "America/Los_Angeles",
    "atlantic standard time": "America/Halifax",
    "gmt standard time": "Europe/London",
    "romance standard time": "Europe/Paris",
    "w. europe standard time": "Europe/Berlin",
    "central europe standard time": "Europe/Budapest",
    "central european standard time": "Europe/Warsaw",
    "e. europe standard time": "Europe/Chisinau",
    "israel standard time": "Asia/Jerusalem",
    "india standard time": "Asia/Kolkata",
    "singapore standard time": "Asia/Singapore",
    "tokyo standard time": "Asia/Tokyo",
    "aus eastern standard time": "Australia/Sydney",
    utc: "UTC",
    gmt: "UTC",
    "etc/utc": "UTC",
    "etc/gmt": "UTC",
};

function resolveZone(tzid: string): string | null {
    const name = tzid.trim();
    const alias = ZONE_ALIASES[name.toLowerCase()];
    if (alias) return alias;
    // Algunos programas le ponen un prefijo: "/freeassociation.sourceforge.net/America/New_York"
    const segments = name.split("/");
    if (isTimeZone(name)) return name;
    return [3, 2].map((count) => segments.slice(-count).join("/")).find(isTimeZone) ?? null;
}

interface Property {
    name: string;
    params: Record<string, string>;
    value: string;
}

/** Une las líneas partidas: la que empieza con un espacio o una tabulación sigue a la anterior. */
function unfold(text: string): string[] {
    const lines: string[][] = [];
    for (const line of text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)) {
        if (/^[ \t]/.test(line) && lines.length > 0) lines[lines.length - 1].push(line.slice(1));
        else lines.push([line]);
    }
    return lines.map((parts) => parts.join(""));
}

/** NOMBRE;PARAM=valor:VALOR. Un parámetro entre comillas puede tener los separadores adentro. */
function parseLine(line: string): Property | null {
    const pieces: string[] = [];
    let quoted = false;
    let from = 0;
    for (let index = 0; index < line.length; index++) {
        const char = line[index];
        if (char === '"') quoted = !quoted;
        else if (!quoted && (char === ";" || char === ":")) {
            pieces.push(line.slice(from, index));
            from = index + 1;
            if (char === ":") {
                const [name, ...rest] = pieces;
                const params = rest.map((param): [string, string] => {
                    const at = param.indexOf("=");
                    return at < 0 ? [param.toUpperCase(), ""] : [param.slice(0, at).toUpperCase(), param.slice(at + 1).replaceAll('"', "")];
                });
                return { name: name.toUpperCase(), params: Object.fromEntries(params), value: line.slice(from) };
            }
        }
    }
    return null;
}

/** Las propiedades del primer VEVENT, sin las de sus alarmas, y el METHOD del calendario. */
function firstEvent(text: string): { properties: Property[]; method: string } | null {
    const properties: Property[] = [];
    let method = "";
    let inEvent = false;
    let depth = 0;
    for (const line of unfold(text)) {
        const property = parseLine(line);
        if (!property) continue;
        const { name } = property;
        const value = property.value.trim().toUpperCase();
        if (!inEvent) {
            if (name === "BEGIN" && value === "VEVENT") inEvent = true;
            else if (name === "METHOD") method = value;
        } else if (name === "BEGIN") depth++;
        else if (name === "END") {
            if (depth === 0) return { properties, method };
            depth--;
        } else if (depth === 0) properties.push(property);
    }
    return null;
}

interface IcsTime {
    at: Date;
    timeZone: string | null;
    allDay: boolean;
    unknownZone: string | null;
}

const DATE_TIME = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/i;

function parseTime({ params, value }: Property): IcsTime | null {
    const match = DATE_TIME.exec(value.trim());
    if (!match) return null;
    const [, year, month, day, hour, minute, second, utc] = match;
    if (Number(year) < 1970) return null;
    const allDay = hour === undefined || params.VALUE?.toUpperCase() === "DATE";
    const wall = `${year}-${month}-${day}T${allDay ? "00:00:00" : `${hour}:${minute}:${second}`}`;
    const named = allDay || utc || !params.TZID ? null : resolveZone(params.TZID);
    const timeZone = !allDay && utc ? "UTC" : named;
    // Sin zona queda la hora como la escribieron: el instante se sabe recién cuando el usuario la elige
    const found = wallToInstant(wall, timeZone ?? "UTC");
    const isUnknown = !allDay && !utc && params.TZID && !named;
    return found && { at: found.at, timeZone, allDay, unknownZone: isUnknown ? oneLine(params.TZID).slice(0, LIMITS.interviewPlatform) : null };
}

const DURATION = /^\+?P(?:(\d{1,4})W)?(?:(\d{1,4})D)?(?:T(?:(\d{1,4})H)?(?:(\d{1,5})M)?(?:(\d{1,6})S)?)?$/i;

function durationMinutes(start: IcsTime, end: Property | undefined, duration: Property | undefined): number | null {
    if (start.allDay) return null;
    let minutes: number | null = null;
    if (end) {
        const until = parseTime(end);
        // Con una de las dos horas en una zona que no se sabe, la resta no dice nada
        if (until && !until.allDay && until.timeZone === null === (start.timeZone === null) && until.unknownZone === start.unknownZone) {
            minutes = (until.at.getTime() - start.at.getTime()) / 60_000;
        }
    } else if (duration) {
        const match = DURATION.exec(duration.value.trim());
        if (match) {
            const [weeks, days, hours, mins, seconds] = match.slice(1).map((part) => Number(part ?? 0));
            minutes = ((weeks * 7 + days) * 24 + hours) * 60 + mins + seconds / 60;
        }
    }
    const rounded = minutes === null ? 0 : Math.round(minutes);
    return rounded > 0 && rounded <= LIMITS.interviewDuration ? rounded : null;
}

const unescapeText = (value: string) => value.replace(/\\([nN,;\\])/g, (_, char: string) => (char === "n" || char === "N" ? "\n" : char));

/** Un texto ajeno en un solo renglón, sin caracteres de control ni de los que dan vuelta la escritura. */
const oneLine = (value: string) => value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/[\p{Bidi_Control}\p{Cs}]/gu, "").replace(/ {2,}/g, " ").trim();

/** Sitios de videollamadas: un link a uno de estos es el de la reunión, esté donde esté. */
const MEETING_HOSTS = [
    "meet.google.com", "zoom.us", "zoom.com", "teams.microsoft.com", "teams.live.com", "webex.com", "whereby.com", "meet.jit.si",
    "gotomeeting.com", "goto.com", "chime.aws", "bluejeans.com", "skype.com",
];

function isMeetingHost(link: string): boolean {
    const { hostname } = new URL(link);
    return MEETING_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

function linksIn(property: Property | undefined): string[] {
    const text = unescapeText(property?.value ?? "").replaceAll("&amp;", "&");
    return (text.match(/https:\/\/[^\s<>"'\\]{1,2048}/gi) ?? []).flatMap((link) => httpsLink(link.replace(/[.,;:!?)\]}]{1,10}$/, "")) ?? []);
}

/** El link de la reunión. Los que no son `https:` se descartan. */
function findMeetingUrl(get: (name: string) => Property | undefined): string | null {
    const declared = ["X-GOOGLE-CONFERENCE", "X-MICROSOFT-SKYPETEAMSMEETINGURL", "CONFERENCE"].flatMap((name) => linksIn(get(name)));
    const placed = [...declared, ...linksIn(get("LOCATION")), ...linksIn(get("URL"))];
    // En la descripción puede haber links a cualquier lado: solo valen los de videollamadas
    return [...placed, ...linksIn(get("DESCRIPTION"))].find(isMeetingHost) ?? placed[0] ?? null;
}

/** Lee el primer VEVENT de una invitación; null si no hay ninguno con fecha o si el archivo pasa el tope. */
export function parseIcs(text: string): IcsEvent | null {
    if (text.length > LIMITS.icsBytes || new TextEncoder().encode(text).length > LIMITS.icsBytes) return null;
    const event = firstEvent(text);
    if (!event) return null;
    const get = (name: string) => event.properties.find((property) => property.name === name);
    const startProperty = get("DTSTART");
    const start = startProperty && parseTime(startProperty);
    if (!start) return null;
    return {
        startsAt: start.at,
        timeZone: start.timeZone,
        durationMinutes: durationMinutes(start, get("DTEND"), get("DURATION")),
        meetingUrl: findMeetingUrl(get),
        summary: oneLine(unescapeText(get("SUMMARY")?.value ?? "")).slice(0, LIMITS.title) || null,
        allDay: start.allDay,
        cancelled: event.method === "CANCEL" || get("STATUS")?.value.trim().toUpperCase() === "CANCELLED",
        repeats: get("RRULE") !== undefined,
        unknownZone: start.unknownZone,
    };
}

const escapeText = (value: string) => value.replace(/[\\;,]/g, "\\$&").replace(/\r\n|\r|\n/g, "\\n");

const utcStamp = (at: Date) => `${at.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;

const MAX_LINE_OCTETS = 75;

/** Parte una línea larga; cada pedazo que sigue empieza con un espacio. Nunca corta una letra por la mitad. */
function foldLine(line: string): string {
    const encoder = new TextEncoder();
    let folded = "";
    let octets = 0;
    for (const char of line) {
        const size = encoder.encode(char).length;
        if (octets + size > MAX_LINE_OCTETS) {
            folded += "\r\n ";
            octets = 1;
        }
        folded += char;
        octets += size;
    }
    return folded;
}

/**
 * Arma el archivo de una entrevista. El UID sale de su id: volver a agregarla actualiza la que ya está en el
 * calendario, y entre dos con el mismo UID vale la de DTSTAMP más nuevo.
 */
export function buildIcs(interview: IcsInput, now: Date = new Date()): string {
    const { startsAt, durationMinutes: minutes } = interview;
    const title = escapeText(interview.title);
    const link = interview.meetingUrl && httpsLink(interview.meetingUrl);
    const lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//KeyWords//Entrevistas//ES",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        `UID:entrevista-${interview.id}@keywords`,
        `DTSTAMP:${utcStamp(now)}`,
        `DTSTART:${utcStamp(startsAt)}`,
        `DTEND:${utcStamp(new Date(startsAt.getTime() + minutes * 60_000))}`,
        `SUMMARY:${title}`,
        ...(link ? [`LOCATION:${escapeText(link)}`, `URL:${link}`] : []),
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-PT1H",
        `DESCRIPTION:${title}`,
        "END:VALARM",
        "END:VEVENT",
        "END:VCALENDAR",
    ];
    return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
