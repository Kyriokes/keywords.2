// Pasar de la hora de una zona al instante y al revés, y mostrar un instante en dos zonas. Puro y sin dependencias:
// las reglas de cada zona, con sus cambios de horario, las trae Intl.

const MAX_ZONE_CHARS = 64;
// Un campo de fecha a medio escribir manda años como "0202"
const MIN_YEAR = 1900;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Desde cuántos días de distancia una fecha se muestra con el año. */
const YEAR_AFTER_DAYS = 180;

// Con la forma Área/Ciudad: Intl también acepta "EST" o "+03:00", que no dicen dónde es
const ZONE_NAME = /^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/;

/** Si es una zona IANA que este motor conoce. */
export function isTimeZone(value: unknown): value is string {
    if (typeof value !== "string" || value.length > MAX_ZONE_CHARS || !ZONE_NAME.test(value)) return false;
    try {
        new Intl.DateTimeFormat("es", { timeZone: value });
        return true;
    } catch {
        return false;
    }
}

/** Las que se ofrecen primero al elegir una. */
export const COMMON_ZONES = [
    "America/Argentina/Buenos_Aires", "America/Montevideo", "America/Santiago", "America/Sao_Paulo", "America/Bogota", "America/Lima",
    "America/Mexico_City", "America/New_York", "America/Chicago", "America/Los_Angeles", "Europe/Madrid", "Europe/London", "Europe/Berlin", "UTC",
];

/** La zona del navegador (o del servidor, si corre ahí). */
export const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const formatters = new Map<string, Intl.DateTimeFormat>();

function wallFormatter(timeZone: string): Intl.DateTimeFormat {
    let formatter = formatters.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
        });
        formatters.set(timeZone, formatter);
    }
    return formatter;
}

/** Lo que hay que sumarle a UTC para tener la hora de la zona en ese instante. */
function zoneOffset(at: number, timeZone: string): number {
    const parts: Record<string, number> = {};
    for (const { type, value } of wallFormatter(timeZone).formatToParts(at)) parts[type] = Number(value);
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(at / 1000) * 1000;
}

const WALL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** La hora de pared leída como si fuera UTC, o null si esa fecha no existe. */
function wallAsUtc(wall: string): number | null {
    if (!WALL.test(wall)) return null;
    const at = Date.parse(`${wall}Z`);
    // Date acepta "2027-02-30" y lo corre a marzo: si no vuelve igual, no existía
    return !Number.isNaN(at) && new Date(at).toISOString().startsWith(wall) && new Date(at).getUTCFullYear() >= MIN_YEAR ? at : null;
}

/** EXACT: pasa una sola vez. REPEATED: el reloj se atrasa y pasa dos veces. MISSING: se adelanta y la saltea. */
export type WallKind = "EXACT" | "REPEATED" | "MISSING";

export interface WallInstant {
    at: Date;
    kind: WallKind;
}

/**
 * El instante de una hora de pared ("2027-01-12T15:00") en una zona, o null si la fecha o la zona no existen. Como en
 * RFC 5545, de una hora repetida vale la primera, y una salteada queda en la que marca el reloj después del cambio.
 */
export function wallToInstant(wall: string, timeZone: string): WallInstant | null {
    const guess = wallAsUtc(wall);
    if (guess === null || !isTimeZone(timeZone)) return null;
    // Los desplazamientos de los dos lados de un cambio que pueda haber ese día
    const before = zoneOffset(guess - DAY_MS, timeZone);
    const after = zoneOffset(guess + DAY_MS, timeZone);
    const matches = [...new Set([before, after])].map((offset) => guess - offset).filter((at) => at + zoneOffset(at, timeZone) === guess);
    if (matches.length === 0) return { at: new Date(guess - before), kind: "MISSING" };
    return { at: new Date(Math.min(...matches)), kind: matches.length > 1 ? "REPEATED" : "EXACT" };
}

/** La hora de pared de un instante, como la esperan los campos de fecha y hora: "2027-01-12T15:00". */
export function instantToWall(at: Date, timeZone: string): string {
    return new Date(at.getTime() + zoneOffset(at.getTime(), timeZone)).toISOString().slice(0, 16);
}

/** Las ciudades que en castellano se escriben distinto que en la zona. */
const CITY_NAMES: Record<string, string> = {
    "America/New_York": "Nueva York",
    "America/Los_Angeles": "Los Ángeles",
    "America/Sao_Paulo": "San Pablo",
    "America/Mexico_City": "Ciudad de México",
    "America/Bogota": "Bogotá",
    "America/Asuncion": "Asunción",
    "Europe/London": "Londres",
    "Europe/Paris": "París",
    "Europe/Berlin": "Berlín",
    "Europe/Lisbon": "Lisboa",
    "Europe/Rome": "Roma",
    "Europe/Amsterdam": "Ámsterdam",
    "Asia/Tokyo": "Tokio",
    "Asia/Singapore": "Singapur",
    "Asia/Jerusalem": "Jerusalén",
    "Australia/Sydney": "Sídney",
    UTC: "hora UTC",
};

export function zoneCity(timeZone: string): string {
    return CITY_NAMES[timeZone] ?? timeZone.slice(timeZone.lastIndexOf("/") + 1).replaceAll("_", " ");
}

/** "12 de enero", con el año si está lejos de `now`. */
export function formatDay(at: Date, timeZone: string, now: Date): string {
    const isFar = Math.abs(at.getTime() - now.getTime()) > YEAR_AFTER_DAYS * DAY_MS;
    return new Intl.DateTimeFormat("es", { day: "numeric", month: "long", year: isFar ? "numeric" : undefined, timeZone }).format(at);
}

const formatTime = (at: Date, timeZone: string) => instantToWall(at, timeZone).slice(11);

/**
 * Un instante en la hora de quien mira y, solo si ese día el reloj de la otra zona marca otra cosa, también en esa:
 * "12 de enero, 15:00" y "13:00 en Nueva York".
 */
export function describeInstant(at: Date, hereZone: string, thereZone: string, now: Date): { here: string; there: string | null } {
    const here = `${formatDay(at, hereZone, now)}, ${formatTime(at, hereZone)}`;
    if (zoneOffset(at.getTime(), hereZone) === zoneOffset(at.getTime(), thereZone)) return { here, there: null };
    const isSameDay = instantToWall(at, hereZone).slice(0, 10) === instantToWall(at, thereZone).slice(0, 10);
    const day = isSameDay ? "" : `${formatDay(at, thereZone, now)}, `;
    return { here, there: `${day}${formatTime(at, thereZone)} en ${zoneCity(thereZone)}` };
}
