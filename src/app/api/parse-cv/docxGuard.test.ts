import { randomBytes } from "node:crypto";
import zlib from "node:zlib";
import mammoth from "mammoth";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOCX_LIMITS, inspectDocxZip } from "./docxGuard";

interface TestEntry {
    name: string;
    /** Bytes tal como van en el zip (ya comprimidos si method es 8) */
    data: Buffer;
    method: 0 | 8;
    /** Tamaño descomprimido que se declara en el directorio central (se puede falsear) */
    declaredSize: number;
    crc?: number;
}

function deflated(name: string, content: Buffer, declaredSize = content.length): TestEntry {
    return { name, data: zlib.deflateRawSync(content), method: 8, declaredSize, crc: zlib.crc32(content) };
}

/** Arma un zip en memoria. `repeat` repite cada entrada del directorio central apuntando a los mismos datos. */
function buildZip(entries: TestEntry[], repeat = 1): Buffer {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.name, "utf8");
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(entry.method, 8);
        local.writeUInt32LE(entry.crc ?? 0, 14);
        local.writeUInt32LE(entry.data.length, 18);
        local.writeUInt32LE(entry.declaredSize, 22);
        local.writeUInt16LE(name.length, 26);
        locals.push(local, name, entry.data);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(entry.method, 10);
        central.writeUInt32LE(entry.crc ?? 0, 16);
        central.writeUInt32LE(entry.data.length, 20);
        central.writeUInt32LE(entry.declaredSize, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(offset, 42);
        for (let i = 0; i < repeat; i++) centrals.push(central, name);

        offset += 30 + name.length + entry.data.length;
    }
    const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
    const records = Math.min(entries.length * repeat, 0xfffe);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(records, 8);
    end.writeUInt16LE(records, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, end]);
}

function docxEntries(documentXml: Buffer): TestEntry[] {
    return [
        deflated(
            "[Content_Types].xml",
            Buffer.from(
                '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
                '<Default Extension="xml" ContentType="application/xml"/>' +
                '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
            )
        ),
        deflated(
            "_rels/.rels",
            Buffer.from(
                '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
            )
        ),
        deflated("word/document.xml", documentXml),
    ];
}

const SMALL_DOCUMENT = Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    "<w:body><w:p><w:r><w:t>Desarrollador React y Node</w:t></w:r></w:p></w:body></w:document>"
);

const MB = 1024 * 1024;

afterEach(() => vi.restoreAllMocks());

describe("inspectDocxZip", () => {
    it("deja pasar un DOCX chico y válido, que mammoth después puede leer", async () => {
        const docx = buildZip(docxEntries(SMALL_DOCUMENT));

        const check = inspectDocxZip(docx);
        expect(check).toMatchObject({ ok: true, entries: 3 });

        const { value } = await mammoth.extractRawText({ buffer: docx });
        expect(value).toContain("Desarrollador React y Node");
    });

    it("rechaza una bomba por el tamaño declarado, rápido y sin inflar nada", () => {
        // 200 MB de ceros que comprimidos pesan unos 200 KB: entra cómodo en el tope de 5 MB de la subida
        const bomb = buildZip(docxEntries(Buffer.alloc(200 * MB)));
        expect(bomb.length).toBeLessThan(MB);
        const inflate = vi.spyOn(zlib, "inflateRawSync");

        const started = performance.now();
        const check = inspectDocxZip(bomb);
        const elapsed = performance.now() - started;

        expect(check).toEqual({ ok: false, reason: "too-large" });
        expect(inflate).not.toHaveBeenCalled();
        expect(elapsed).toBeLessThan(100);
    });

    it("rechaza una bomba que miente el tamaño declarado sin inflarla entera", () => {
        const real = Buffer.alloc(64 * MB);
        const entries = docxEntries(SMALL_DOCUMENT);
        entries[2] = deflated("word/document.xml", real, 1_000);
        const inflate = vi.spyOn(zlib, "inflateRawSync");

        const check = inspectDocxZip(buildZip(entries));

        expect(check).toEqual({ ok: false, reason: "too-large" });
        // El inflado se pidió con tope: nunca se arma el documento completo en memoria
        const caps = inflate.mock.calls.map(([, options]) => (options as zlib.ZlibOptions).maxOutputLength ?? Infinity);
        expect(Math.max(...caps)).toBeLessThanOrEqual(DOCX_LIMITS.maxEntryBytes + 1);
    });

    it("rechaza muchas entradas que apuntan a los mismos datos, sin inflarlos", () => {
        // Un zip legítimo nunca comparte datos entre entradas
        const entries = [deflated("word/media/foto.png", Buffer.alloc(2 * MB), 10)];
        const inflate = vi.spyOn(zlib, "inflateRawSync");

        expect(inspectDocxZip(buildZip(entries, 20))).toEqual({ ok: false, reason: "invalid" });
        expect(inflate).not.toHaveBeenCalled();
    });

    it("rechaza rápido muchas entradas que apuntan a un flujo de bloques vacíos", () => {
        // Bloques DEFLATE sin comprimir y vacíos: 1 MB de entrada que infla a 0 bytes, así que el tope de salida no corta nada
        const emptyBlock = Buffer.from([0x00, 0x00, 0x00, 0xff, 0xff]);
        const blocks = Buffer.concat([...Array(200_000).fill(emptyBlock), Buffer.from([0x01, 0x00, 0x00, 0xff, 0xff])]);
        const empty: TestEntry = { name: "word/vacio.xml", data: blocks, method: 8, declaredSize: 0 };
        const inflate = vi.spyOn(zlib, "inflateRawSync");

        const started = performance.now();
        const check = inspectDocxZip(buildZip([empty], DOCX_LIMITS.maxEntries));
        const elapsed = performance.now() - started;

        expect(check).toEqual({ ok: false, reason: "invalid" });
        expect(inflate).not.toHaveBeenCalled();
        expect(elapsed).toBeLessThan(200);
    });

    it("rechaza un document.xml denso aunque entre en el tope de los binarios", () => {
        // 4 MB de párrafos vacíos: comprimido pesa unos KB y el árbol XML que arma mammoth ocupa más de 1 GB
        const dense = Buffer.from("<w:p/>".repeat((4 * MB) / 6));

        expect(inspectDocxZip(buildZip(docxEntries(dense)))).toEqual({ ok: false, reason: "too-large" });
    });

    it("rechaza XML denso repartido entre varias partes", () => {
        // Cada parte sola entra en el tope por parte XML; sumadas no
        const part = Buffer.from("<w:p/>".repeat(Math.floor((DOCX_LIMITS.maxXmlEntryBytes - 1) / 6)));
        const names = ["word/styles.xml", "word/numbering.xml", "word/footnotes.xml", "word/endnotes.xml", "word/comments.xml"];
        const entries = [...docxEntries(SMALL_DOCUMENT), ...names.map((name) => deflated(name, part))];

        expect(inspectDocxZip(buildZip(entries))).toEqual({ ok: false, reason: "too-large" });
    });

    it("rechaza XML denso escondido con nombre de imagen", () => {
        // mammoth lee como XML lo que digan las relaciones, sin mirar la extensión
        const dense = Buffer.from("<w:p/>".repeat((2 * MB) / 6));
        const entries = [...docxEntries(SMALL_DOCUMENT), deflated("word/media/image1.png", dense)];

        expect(inspectDocxZip(buildZip(entries))).toEqual({ ok: false, reason: "too-large" });
    });

    it("deja pasar imágenes reales de varios MB", () => {
        // Los datos de una imagen ya comprimida se parecen a bytes al azar
        const photo: TestEntry = { name: "word/media/foto.jpg", data: randomBytes(4 * MB), method: 0, declaredSize: 4 * MB };

        expect(inspectDocxZip(buildZip([...docxEntries(SMALL_DOCUMENT), photo]))).toMatchObject({ ok: true, entries: 4 });
    });

    it("rechaza un zip con demasiadas entradas", () => {
        const entries = [deflated("a.xml", Buffer.from("<a/>"))];

        expect(inspectDocxZip(buildZip(entries, DOCX_LIMITS.maxEntries + 1))).toEqual({ ok: false, reason: "too-many-entries" });
    });

    it("rechaza lo que no es un zip o está truncado", () => {
        expect(inspectDocxZip(Buffer.from("esto no es un docx"))).toEqual({ ok: false, reason: "invalid" });
        expect(inspectDocxZip(Buffer.alloc(0))).toEqual({ ok: false, reason: "invalid" });

        const docx = buildZip(docxEntries(SMALL_DOCUMENT));
        // Sin los primeros bytes los desplazamientos del directorio ya no coinciden
        expect(inspectDocxZip(docx.subarray(10))).toEqual({ ok: false, reason: "invalid" });
    });

    it("rechaza zip64 y métodos de compresión que no son STORE ni DEFLATE", () => {
        const zip64 = buildZip(docxEntries(SMALL_DOCUMENT));
        zip64.writeUInt16LE(0xffff, zip64.length - 22 + 10);
        expect(inspectDocxZip(zip64)).toEqual({ ok: false, reason: "invalid" });

        const entries = docxEntries(SMALL_DOCUMENT);
        entries[2] = { ...entries[2], method: 9 as 8 };
        expect(inspectDocxZip(buildZip(entries))).toEqual({ ok: false, reason: "invalid" });
    });

    it("cuenta las entradas sin comprimir por lo que realmente ocupan", () => {
        const stored: TestEntry = { name: "word/media/foto.png", data: Buffer.alloc(1_000, 7), method: 0, declaredSize: 1_000 };

        expect(inspectDocxZip(buildZip([...docxEntries(SMALL_DOCUMENT), stored]))).toMatchObject({ ok: true, entries: 4 });
    });
});
