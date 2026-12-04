import zlib from "node:zlib";

/**
 * Topes de lo que un DOCX puede ocupar una vez descomprimido. Un CV real queda muy por debajo:
 * el document.xml pesa decenas o cientos de KB y las imágenes ya vienen comprimidas, así que ocupan casi lo mismo que en el archivo.
 * Lo caro no son los bytes sino el XML: mammoth arma un árbol con cada etiqueta y atributo, y ese árbol ocupa
 * cientos de veces lo que el texto (2 MB de "<w:p/>" llegan a más de 500 MB de memoria).
 */
export const DOCX_LIMITS = {
    /** Cantidad de entradas del zip */
    maxEntries: 1_000,
    /** Bytes descomprimidos de una entrada binaria (imágenes y demás) */
    maxEntryBytes: 8 * 1024 * 1024,
    /** Bytes descomprimidos de una parte XML (.xml o .rels), lo que mammoth convierte en árbol */
    maxXmlEntryBytes: 2 * 1024 * 1024,
    /** Bytes descomprimidos de todas las partes XML sumadas */
    maxXmlTotalBytes: 4 * 1024 * 1024,
    /** Bytes descomprimidos de todas las entradas sumadas */
    maxTotalBytes: 25 * 1024 * 1024,
    /**
     * Cantidad de "<" y "=" en todo el contenido descomprimido: acota las etiquetas y atributos que puede tener
     * el árbol XML, aunque la parte venga con nombre de imagen (mammoth lee como XML lo que digan las relaciones,
     * sin mirar la extensión). Una imagen real tiene uno cada ~128 bytes; un CV real, pocas decenas de miles en total.
     * El peor caso que pasa (150.000 "<w:p/>", menos de 1 MB) deja a mammoth en unos 375 MB de memoria pico.
     */
    maxMarkupTokens: 150_000,
} as const;

export type DocxCheck =
    | { ok: true; entries: number; totalBytes: number }
    | { ok: false; reason: "invalid" | "too-many-entries" | "too-large" };

const END_OF_CENTRAL_DIR = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const CENTRAL_FILE_HEADER = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const END_OF_CENTRAL_DIR_SIZE = 22;
const CENTRAL_HEADER_SIZE = 46;
const LOCAL_HEADER_SIZE = 30;
const MAX_16 = 0xffff;
const MAX_32 = 0xffffffff;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

interface ZipEntry {
    /** Si mammoth la puede leer como XML por su nombre (.xml o .rels) */
    isXml: boolean;
    method: number;
    compressedSize: number;
    declaredSize: number;
    localHeaderOffset: number;
}

const INVALID: DocxCheck = { ok: false, reason: "invalid" };
const TOO_LARGE: DocxCheck = { ok: false, reason: "too-large" };

/**
 * Lee el directorio central igual que JSZip (el lector que usa mammoth): mismo fin de directorio,
 * mismos desplazamientos y tamaños. Lo que JSZip resolvería de otra forma (zip64, datos antepuestos,
 * cifrado) se rechaza, para que lo revisado acá sean exactamente los bytes que después se inflan.
 */
function readEntries(buffer: Buffer): ZipEntry[] | DocxCheck {
    const end = buffer.lastIndexOf(END_OF_CENTRAL_DIR);
    if (end < 0 || end + END_OF_CENTRAL_DIR_SIZE > buffer.length) return INVALID;

    const diskNumber = buffer.readUInt16LE(end + 4);
    const diskWithCentralDir = buffer.readUInt16LE(end + 6);
    const recordsOnDisk = buffer.readUInt16LE(end + 8);
    const records = buffer.readUInt16LE(end + 10);
    const centralDirSize = buffer.readUInt32LE(end + 12);
    const centralDirOffset = buffer.readUInt32LE(end + 16);

    // Con cualquiera de estos valores JSZip pasa a leer el formato zip64; un CV de 5 MB no lo necesita
    const isZip64 = [diskNumber, diskWithCentralDir, recordsOnDisk, records].includes(MAX_16)
        || centralDirSize === MAX_32 || centralDirOffset === MAX_32;
    if (isZip64) return INVALID;
    // Si el directorio no termina justo donde empieza su cierre, JSZip corre todos los desplazamientos
    if (centralDirOffset + centralDirSize !== end) return INVALID;
    if (records > DOCX_LIMITS.maxEntries) return { ok: false, reason: "too-many-entries" };

    const entries: ZipEntry[] = [];
    let cursor = centralDirOffset;
    // JSZip no se guía por la cantidad declarada: sigue mientras encuentre la firma de una entrada
    while (cursor + 4 <= buffer.length && buffer.readUInt32LE(cursor) === CENTRAL_FILE_HEADER) {
        if (cursor + CENTRAL_HEADER_SIZE > buffer.length) return INVALID;
        if (entries.length >= DOCX_LIMITS.maxEntries) return { ok: false, reason: "too-many-entries" };

        const bitFlag = buffer.readUInt16LE(cursor + 8);
        const nameStart = cursor + CENTRAL_HEADER_SIZE;
        const name = buffer.toString("latin1", nameStart, Math.min(nameStart + buffer.readUInt16LE(cursor + 28), buffer.length));
        const entry: ZipEntry = {
            isXml: /\.(xml|rels)$/i.test(name),
            method: buffer.readUInt16LE(cursor + 10),
            compressedSize: buffer.readUInt32LE(cursor + 20),
            declaredSize: buffer.readUInt32LE(cursor + 24),
            localHeaderOffset: buffer.readUInt32LE(cursor + 42),
        };
        const isEncrypted = (bitFlag & 1) === 1;
        const needsZip64 = [entry.compressedSize, entry.declaredSize, entry.localHeaderOffset].includes(MAX_32);
        if (isEncrypted || needsZip64) return INVALID;
        if (entry.method !== METHOD_STORE && entry.method !== METHOD_DEFLATE) return INVALID;
        entries.push(entry);

        cursor += CENTRAL_HEADER_SIZE
            + buffer.readUInt16LE(cursor + 28) // nombre
            + buffer.readUInt16LE(cursor + 30) // campos extra
            + buffer.readUInt16LE(cursor + 32); // comentario
    }
    if (entries.length === 0) return INVALID;
    return entries;
}

interface LocatedEntry extends ZipEntry {
    /** Desde el encabezado local hasta el final de los datos comprimidos */
    start: number;
    stop: number;
    data: Buffer;
}

/** Ubica los bytes comprimidos de la entrada como lo hace JSZip: tamaño del directorio central, inicio del encabezado local. */
function locate(buffer: Buffer, entry: ZipEntry): LocatedEntry | null {
    const local = entry.localHeaderOffset;
    if (local + LOCAL_HEADER_SIZE > buffer.length || buffer.readUInt32LE(local) !== LOCAL_FILE_HEADER) return null;
    const dataStart = local + LOCAL_HEADER_SIZE + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const stop = dataStart + entry.compressedSize;
    if (stop > buffer.length) return null;
    return { ...entry, start: local, stop, data: buffer.subarray(dataStart, stop) };
}

/**
 * En un zip legítimo cada entrada tiene sus propios bytes. Si dos se pisan, el archivo está armado para que
 * los mismos datos se inflen muchas veces: así, lo que se infla en total nunca supera el tamaño de la subida.
 */
function overlaps(entries: LocatedEntry[]): boolean {
    const sorted = [...entries].sort((a, b) => a.start - b.start);
    return sorted.some((entry, i) => i > 0 && entry.start < sorted[i - 1].stop);
}

const LESS_THAN = 0x3c;
const EQUALS = 0x3d;

/** Cuántos "<" y "=" tiene el contenido: cada etiqueta y cada atributo es un nodo del árbol XML que arma mammoth. */
function countMarkup(content: Buffer): number {
    let count = 0;
    for (let i = 0; i < content.length; i++) {
        const byte = content[i];
        if (byte === LESS_THAN || byte === EQUALS) count++;
    }
    return count;
}

/**
 * Revisa un DOCX antes de pasárselo a mammoth, que descomprime cada parte entera en memoria y sin tope.
 * Primero mira los tamaños declarados, sin inflar nada: alcanza para frenar la bomba común.
 * Como el tamaño declarado se puede falsear, después infla cada entrada con un tope duro (maxOutputLength):
 * el inflado se corta apenas lo supera, así que el costo queda acotado por DOCX_LIMITS y no por lo que diga el archivo.
 * Lo que entra al inflado también queda acotado: las entradas no pueden compartir bytes, así que en total
 * se infla a lo sumo el tamaño de la subida.
 */
export function inspectDocxZip(buffer: Buffer): DocxCheck {
    const read = readEntries(buffer);
    if (!Array.isArray(read)) return read;

    const entries: LocatedEntry[] = [];
    for (const entry of read) {
        const located = locate(buffer, entry);
        if (!located) return INVALID;
        entries.push(located);
    }
    if (overlaps(entries)) return INVALID;

    let declaredTotal = 0;
    let declaredXml = 0;
    for (const entry of entries) {
        const declared = entry.method === METHOD_STORE ? entry.compressedSize : entry.declaredSize;
        const maxEntry = entry.isXml ? DOCX_LIMITS.maxXmlEntryBytes : DOCX_LIMITS.maxEntryBytes;
        declaredTotal += declared;
        if (entry.isXml) declaredXml += declared;
        if (declared > maxEntry || declaredTotal > DOCX_LIMITS.maxTotalBytes || declaredXml > DOCX_LIMITS.maxXmlTotalBytes) {
            return TOO_LARGE;
        }
    }

    let totalBytes = 0;
    let xmlBytes = 0;
    let markupTokens = 0;
    for (const entry of entries) {
        const allowed = entry.isXml
            ? Math.min(DOCX_LIMITS.maxXmlEntryBytes, DOCX_LIMITS.maxXmlTotalBytes - xmlBytes, DOCX_LIMITS.maxTotalBytes - totalBytes)
            : Math.min(DOCX_LIMITS.maxEntryBytes, DOCX_LIMITS.maxTotalBytes - totalBytes);
        let content = entry.data;
        if (entry.method === METHOD_DEFLATE && entry.data.length > 0) {
            try {
                // Un byte de margen: si el resultado lo ocupa, la entrada superaba lo permitido
                content = zlib.inflateRawSync(entry.data, { maxOutputLength: allowed + 1 });
            } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                return code === "ERR_BUFFER_TOO_LARGE" ? TOO_LARGE : INVALID;
            }
        }
        if (content.length > allowed) return TOO_LARGE;
        totalBytes += content.length;
        if (entry.isXml) xmlBytes += content.length;

        markupTokens += countMarkup(content);
        if (markupTokens > DOCX_LIMITS.maxMarkupTokens) return TOO_LARGE;
    }

    return { ok: true, entries: entries.length, totalBytes };
}
