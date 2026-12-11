import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { inspectPdf, PDF_LIMITS } from "./pdfGuard";

/** PDF mínimo con un stream por cada dato, con el diccionario que se le pase (y, si hace falta, otra forma de abrir los datos). */
function pdfWith(...streams: Array<{ dict: string; data: Buffer; keyword?: string }>): Buffer {
    const parts: Buffer[] = [Buffer.from("%PDF-1.7\n")];
    streams.forEach(({ dict, data, keyword = "\nstream\n" }, i) => {
        parts.push(Buffer.from(`${i + 1} 0 obj\n<< /Length ${data.length} ${dict} >>${keyword}`, "latin1"), data, Buffer.from("\nendstream\nendobj\n"));
    });
    parts.push(Buffer.from("trailer\n<< /Root 1 0 R >>\n%%EOF\n"));
    return Buffer.concat(parts);
}

const flate = (content: Buffer) => zlib.deflateSync(content, { level: 9 });
const ascii85 = (data: Buffer) => {
    let out = "";
    for (let i = 0; i < data.length; i += 4) {
        const chunk = Buffer.alloc(4);
        data.copy(chunk, 0, i, i + 4);
        let value = chunk.readUInt32BE(0);
        const digits: string[] = [];
        for (let k = 0; k < 5; k++) {
            digits.unshift(String.fromCharCode((value % 85) + 33));
            value = Math.floor(value / 85);
        }
        out += digits.slice(0, Math.min(5, data.length - i + 1)).join("");
    }
    return Buffer.from(`${out}~>`);
};

const BOMB = Buffer.alloc(PDF_LIMITS.maxTotalBytes + 1024 * 1024);

describe("inspectPdf", () => {
    it("deja pasar un PDF normal y cuenta lo que infla", () => {
        const text = Buffer.from("BT /F1 12 Tf (Desarrollador React) Tj ET\n".repeat(50));
        const result = inspectPdf(pdfWith({ dict: "/Filter /FlateDecode", data: flate(text) }));
        expect(result).toEqual({ ok: true, streams: 1, totalBytes: text.length });
    });

    it("rechaza lo que no es un PDF", () => {
        expect(inspectPdf(Buffer.from("hola"))).toEqual({ ok: false, reason: "invalid" });
    });

    it("frena la bomba de descompresión sin inflarla entera", () => {
        const start = performance.now();
        expect(inspectPdf(pdfWith({ dict: "/Filter /FlateDecode", data: flate(BOMB) }))).toEqual({ ok: false, reason: "too-large" });
        expect(performance.now() - start).toBeLessThan(2_000);
    });

    it("suma lo inflado de todos los streams", () => {
        const half = flate(Buffer.alloc(PDF_LIMITS.maxTotalBytes / 2 + 1));
        expect(inspectPdf(pdfWith({ dict: "/Filter /Fl", data: half }, { dict: "/Filter /Fl", data: half }))).toEqual({
            ok: false,
            reason: "too-large",
        });
    });

    it("no le cree al diccionario: mide por el contenido aunque diga otra cosa o mienta el largo", () => {
        const data = flate(BOMB);
        const lying = Buffer.concat([data.subarray(0, 100), Buffer.from("\nendstream\n"), data.subarray(100)]);
        expect(inspectPdf(pdfWith({ dict: "", data: flate(BOMB) })).ok).toBe(false);
        // Un "endstream" falso en el medio de los datos no corta la medición
        expect(inspectPdf(pdfWith({ dict: "/Filter /FlateDecode", data: lying })).ok).toBe(false);
    });

    it("sigue las capas anidadas: Flate dentro de Flate y Flate dentro de ASCII85", () => {
        expect(inspectPdf(pdfWith({ dict: "/Filter [/FlateDecode /FlateDecode]", data: flate(flate(BOMB)) }))).toEqual({
            ok: false,
            reason: "too-large",
        });
        expect(inspectPdf(pdfWith({ dict: "/Filter [/ASCII85Decode /FlateDecode]", data: ascii85(flate(BOMB)) }))).toEqual({
            ok: false,
            reason: "too-large",
        });
    });

    it("acepta ASCII85 + Flate de un CV real", () => {
        const text = Buffer.from("BT (Sergio) Tj ET\n".repeat(20));
        expect(inspectPdf(pdfWith({ dict: "/Filter [/A85 /Fl]", data: ascii85(flate(text)) }))).toMatchObject({ ok: true });
    });

    it("rechaza los PDF cifrados y las compresiones que no mide, también con escapes en el nombre", () => {
        const small = flate(Buffer.from("hola"));
        expect(inspectPdf(Buffer.concat([pdfWith({ dict: "", data: small }), Buffer.from("<< /Encrypt 9 0 R >>")]))).toEqual({
            ok: false,
            reason: "encrypted",
        });
        expect(inspectPdf(pdfWith({ dict: "/Filter /LZWDecode", data: small }))).toEqual({ ok: false, reason: "unsupported" });
        expect(inspectPdf(pdfWith({ dict: "/Filter [/AHx %comentario ]\n /RL]", data: small }))).toEqual({ ok: false, reason: "unsupported" });
        expect(inspectPdf(pdfWith({ dict: "/Fil#74er /Run#4CengthDecode", data: small }))).toEqual({ ok: false, reason: "unsupported" });
        expect(inspectPdf(pdfWith({ dict: "/Filter 7 0 R", data: small }))).toEqual({ ok: false, reason: "unsupported" });
    });

    it("no confunde un /RL suelto en datos binarios con un filtro", () => {
        const data = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from("/RLé binario")]);
        expect(inspectPdf(pdfWith({ dict: "/Filter /DCTDecode", data })).ok).toBe(true);
    });

    it("rechaza un stream Flate dañado", () => {
        const broken = Buffer.from([0x78, 0x9c, 0xff, 0xff, 0xff, 0xff]);
        expect(inspectPdf(pdfWith({ dict: "/Filter /FlateDecode", data: broken }))).toEqual({ ok: false, reason: "invalid" });
    });

    it("mide el stream aunque haya algo entre la palabra 'stream' y el salto de línea", () => {
        // El lector de PDF descarta lo que quede de ese renglón, sea lo que sea, y los datos empiezan en el siguiente
        const bomb = flate(BOMB);
        for (const keyword of ["\nstream \n", "\nstream\t\r\n", "\nstream%comentario\n", "stream(texto\r", "\nstream\u0000\u00ff basura\n"]) {
            expect(inspectPdf(pdfWith({ dict: "/Filter /FlateDecode", data: bomb, keyword })), JSON.stringify(keyword)).toEqual({
                ok: false,
                reason: "too-large",
            });
        }
    });

    it("cuenta un stream normal escrito con espacios después de 'stream'", () => {
        const text = Buffer.from("BT /F1 12 Tf (Desarrollador React) Tj ET\n".repeat(50));
        const result = inspectPdf(pdfWith({ dict: "/Filter /FlateDecode", data: flate(text), keyword: "\nstream  \r\n" }));
        expect(result).toEqual({ ok: true, streams: 1, totalBytes: text.length });
    });

    it("un 'endstream' escrito antes en el mismo renglón no tapa al stream que sigue", () => {
        const pdf = pdfWith({ dict: "/Nota (endstream) /Filter /FlateDecode", data: flate(BOMB), keyword: " stream\n" });
        expect(inspectPdf(pdf)).toEqual({ ok: false, reason: "too-large" });
    });

    it("varios 'stream' en el mismo renglón son un solo stream", () => {
        const text = Buffer.from("BT (Sergio) Tj ET\n".repeat(20));
        const pdf = pdfWith({ dict: "/Nota (stream) /Filter /FlateDecode", data: flate(text), keyword: " stream stream\n" });
        expect(inspectPdf(pdf)).toEqual({ ok: true, streams: 1, totalBytes: text.length });
    });

    it("no toma por stream una palabra más larga dentro de un texto sin comprimir", () => {
        // "streaming" no abre datos; sin esto, el renglón siguiente ("(S" parece un encabezado zlib) se rechazaba por dañado
        const content = Buffer.from("BT (Plataforma de streaming) Tj\n(Senior Developer) Tj ET\n");
        expect(inspectPdf(pdfWith({ dict: "", data: content }))).toEqual({ ok: true, streams: 0, totalBytes: 0 });
    });

    it("no toma por stream una palabra que termina en 'stream' dentro de un texto sin comprimir", () => {
        // pdf2json solo abre datos con un "stream" que sigue al cierre de un diccionario; sin esto, el renglón
        // siguiente ("(S", "x^" parecen encabezados zlib) se rechazaba por dañado
        for (const line of ["(Kafka, Mainstream) Tj\n(Senior Developer) Tj", "(Livestream) Tj\nx^ Tj", "(Downstream/ETL) Tj\n(Senior) Tj", "(Upstream ) Tj\nhC Tj"]) {
            const content = Buffer.from(`BT /F1 12 Tf 72 700 Td 14 TL\n${line} ET\n`);
            expect(inspectPdf(pdfWith({ dict: "", data: content })), line).toEqual({ ok: true, streams: 0, totalBytes: 0 });
        }
    });

    it("mide el stream aunque haya espacios o un comentario entre el diccionario y 'stream'", () => {
        for (const keyword of ["\n\nstream\n", " %comentario\r\nstream\n", "\r\n\tstream\r\n"]) {
            expect(inspectPdf(pdfWith({ dict: "/Filter /FlateDecode", data: flate(BOMB), keyword })), JSON.stringify(keyword)).toEqual({
                ok: false,
                reason: "too-large",
            });
        }
    });

    it("se mantiene acotado con miles de 'stream' en un renglón que nunca termina", () => {
        const repeated = Buffer.from("stream ".repeat(600_000));
        const start = performance.now();
        const result = inspectPdf(Buffer.concat([Buffer.from("%PDF-1.7\n"), repeated]));
        expect(result).toEqual({ ok: true, streams: 0, totalBytes: 0 });
        expect(performance.now() - start).toBeLessThan(2_000);
    });

    it("se mantiene acotado con miles de streams superpuestos", () => {
        // Muchos "stream" seguidos dentro de un mismo bloque, cada uno después de un diccionario: cada uno se
        // leería hasta el final del archivo
        const repeated = Buffer.from(`>>stream\n${"x".repeat(10)}`.repeat(200_000));
        const start = performance.now();
        const result = inspectPdf(Buffer.concat([Buffer.from("%PDF-1.7\n<< /Filter /A85 >>\n"), repeated]));
        expect(result).toEqual({ ok: false, reason: "too-large" });
        expect(performance.now() - start).toBeLessThan(2_000);
    });
});
