import { describe, expect, it } from "vitest";
import { describeInstant, formatDay, instantToWall, isTimeZone, wallToInstant, zoneCity } from "./zonedTime";

const BUENOS_AIRES = "America/Argentina/Buenos_Aires";
const NEW_YORK = "America/New_York";
const NOW = new Date("2026-12-24T12:00:00.000Z");

describe("isTimeZone", () => {
    it.each([BUENOS_AIRES, NEW_YORK, "UTC", "Etc/GMT+3", "Asia/Kolkata"])("%s sirve", (zone) => expect(isTimeZone(zone)).toBe(true));

    it.each(["", "Argentina Standard Time", "EST", "+03:00", "America/Springfield", "America/New_York\nX", `America/${"a".repeat(200)}`, null, undefined, {}])(
        "%j no",
        (zone) => expect(isTimeZone(zone)).toBe(false)
    );
});

describe("wallToInstant", () => {
    const at = (wall: string, zone: string) => {
        const found = wallToInstant(wall, zone);
        return found && [found.at.toISOString(), found.kind];
    };

    it("pasa la hora de una zona al instante", () => {
        expect(at("2027-01-12T15:00", BUENOS_AIRES)).toEqual(["2027-01-12T18:00:00.000Z", "EXACT"]);
        expect(at("2027-01-12T15:00", NEW_YORK)).toEqual(["2027-01-12T20:00:00.000Z", "EXACT"]);
        expect(at("2026-07-12T15:00", NEW_YORK)).toEqual(["2026-07-12T19:00:00.000Z", "EXACT"]);
        expect(at("2027-01-12T15:00", "Asia/Kolkata")).toEqual(["2027-01-12T09:30:00.000Z", "EXACT"]);
        expect(at("2027-01-12T00:30", "UTC")).toEqual(["2027-01-12T00:30:00.000Z", "EXACT"]);
    });

    // En Nueva York el 8 de marzo de 2026 el reloj pasa de la 1:59 a las 3:00
    it("una hora que no existe lo dice, y queda en la que marca el reloj después del cambio", () => {
        expect(at("2026-03-08T01:59", NEW_YORK)).toEqual(["2026-03-08T06:59:00.000Z", "EXACT"]);
        expect(at("2026-03-08T02:30", NEW_YORK)).toEqual(["2026-03-08T07:30:00.000Z", "MISSING"]);
        expect(at("2026-03-08T03:00", NEW_YORK)).toEqual(["2026-03-08T07:00:00.000Z", "EXACT"]);
    });

    // El 1 de noviembre la hora de la 1 pasa dos veces
    it("una hora repetida es la primera, y lo dice", () => {
        expect(at("2026-11-01T00:59", NEW_YORK)).toEqual(["2026-11-01T04:59:00.000Z", "EXACT"]);
        expect(at("2026-11-01T01:30", NEW_YORK)).toEqual(["2026-11-01T05:30:00.000Z", "REPEATED"]);
        expect(at("2026-11-01T02:00", NEW_YORK)).toEqual(["2026-11-01T07:00:00.000Z", "EXACT"]);
    });

    it.each([
        ["2027-02-30T10:00", BUENOS_AIRES],
        ["2027-01-12T25:00", BUENOS_AIRES],
        ["2027-01-12", BUENOS_AIRES],
        ["", BUENOS_AIRES],
        // El campo de fecha mientras se escribe el año
        ["0202-01-12T15:00", BUENOS_AIRES],
        ["2027-01-12T15:00", "Marte/Olimpo"],
    ])("%j en %s no es una fecha", (wall, zone) => expect(wallToInstant(wall, zone)).toBeNull());

    it("ida y vuelta da la misma hora", () => {
        expect(instantToWall(new Date("2027-01-12T18:00:00.000Z"), BUENOS_AIRES)).toBe("2027-01-12T15:00");
        expect(instantToWall(new Date("2027-01-12T03:00:00.000Z"), BUENOS_AIRES)).toBe("2027-01-12T00:00");
    });
});

describe("cómo se muestra", () => {
    const instant = new Date("2027-01-12T18:00:00.000Z");

    it("en la misma zona, o con el mismo desplazamiento ese día, una sola hora", () => {
        expect(describeInstant(instant, BUENOS_AIRES, BUENOS_AIRES, NOW)).toEqual({ here: "12 de enero, 15:00", there: null });
        expect(describeInstant(instant, BUENOS_AIRES, "America/Sao_Paulo", NOW)).toEqual({ here: "12 de enero, 15:00", there: null });
    });

    it("si difiere, también la otra con la ciudad", () => {
        expect(describeInstant(instant, BUENOS_AIRES, NEW_YORK, NOW)).toEqual({ here: "12 de enero, 15:00", there: "13:00 en Nueva York" });
    });

    it("la diferencia es la de ese día: en julio Madrid y Buenos Aires están a 5 horas, y en enero a 4", () => {
        expect(describeInstant(new Date("2026-07-12T18:00:00.000Z"), BUENOS_AIRES, "Europe/Madrid", NOW).there).toBe("20:00 en Madrid");
        expect(describeInstant(instant, BUENOS_AIRES, "Europe/Madrid", NOW).there).toBe("19:00 en Madrid");
    });

    it("si allá es otro día, lo dice", () => {
        expect(describeInstant(instant, BUENOS_AIRES, "Asia/Tokyo", NOW).there).toBe("13 de enero, 03:00 en Tokio");
    });

    it("con el año solo cuando está lejos", () => {
        expect(formatDay(instant, BUENOS_AIRES, NOW)).toBe("12 de enero");
        expect(formatDay(new Date("2026-01-12T18:00:00.000Z"), BUENOS_AIRES, NOW)).toBe("12 de enero de 2026");
    });

    it("la ciudad sale de la zona", () => {
        expect(zoneCity(BUENOS_AIRES)).toBe("Buenos Aires");
        expect(zoneCity("America/Port_of_Spain")).toBe("Port of Spain");
        expect(zoneCity("UTC")).toBe("hora UTC");
    });
});
