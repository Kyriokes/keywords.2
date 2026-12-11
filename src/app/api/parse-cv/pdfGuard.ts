import zlib from "node:zlib";

/**
 * Topes de lo que un PDF puede ocupar una vez descomprimido. pdf2json infla cada stream entero en memoria
 * y sin tope: un PDF de 400 KB armado a propósito llegaba a 400 MB de contenido y ~580 MB de memoria.
 * Un CV real queda muy por debajo: unas decenas de KB de texto por página más las fuentes embebidas
 * (de 30 PDFs reales de todo tipo, solo un digesto jurídico de cientos de páginas pasaba los 64 MB).
 */
export const PDF_LIMITS = {
    /** Bytes descomprimidos de todos los streams sumados */
    maxTotalBytes: 64 * 1024 * 1024,
    /** Capas de compresión anidadas que se siguen ("ASCII85 → Flate", "Flate → Flate") */
    maxDepth: 4,
} as const;

export type PdfCheck =
    | { ok: true; streams: number; totalBytes: number }
    | { ok: false; reason: "invalid" | "encrypted" | "unsupported" | "too-large" };

const INVALID: PdfCheck = { ok: false, reason: "invalid" };
const ENCRYPTED: PdfCheck = { ok: false, reason: "encrypted" };
const UNSUPPORTED: PdfCheck = { ok: false, reason: "unsupported" };
const TOO_LARGE: PdfCheck = { ok: false, reason: "too-large" };

// Espacio o comentario entre la clave /Filter y su valor
const GAP = String.raw`(?:\s|%[^\r\n]*[\r\n])*`;
// Contenido de un arreglo de filtros, que también puede traer comentarios
const ARRAY_BODY = String.raw`(?:[^\]%]|%[^\r\n]*[\r\n])*`;
/** Compresiones que pdf2json abre y que este control no mide (también por su abreviatura). */
const UNMEASURED_FILTER = new RegExp(
    String.raw`/Filter${GAP}(?:\[${ARRAY_BODY})?/(?:LZWDecode|LZW|RunLengthDecode|RL)(?![A-Za-z0-9])`
);
/** Filtro indirecto ("/Filter 12 0 R"): el valor vive en otro objeto, quizás comprimido, y no se puede revisar. */
const INDIRECT_FILTER = new RegExp(String.raw`/Filter${GAP}(?:\[${ARRAY_BODY}?)?\d+\s+\d+\s+R(?![A-Za-z0-9])`);
const ASCII85_FILTER = /\/(?:ASCII85Decode|A85)(?![A-Za-z0-9])/;
const ASCIIHEX_FILTER = /\/(?:ASCIIHexDecode|AHx)(?![A-Za-z0-9])/;
// Palabra clave que abre los datos de un stream, como la lee pdf2json: solo justo después del cierre de un
// diccionario (">>", con espacios o comentarios en el medio) y como palabra entera, seguida de un espacio o un
// delimitador de PDF. Así no se toma por stream "endstream", "streaming" ni una palabra que termina en
// "stream" ("Mainstream)") dentro de un texto sin comprimir
const STREAM_KEYWORD = />>(?:[\x00\t\n\f\r ]|%[^\r\n]*(?:\r\n|\r|\n))*stream(?=[\x00\t\n\f\r %()/<>[\]{}])/g;

/**
 * Dónde empiezan los datos de un stream: pdf2json descarta lo que quede del renglón de la palabra "stream",
 * sea lo que sea, y lee desde el renglón siguiente. Devuelve -1 si el archivo termina antes.
 */
function nextLineStart(text: string, from: number): number {
    for (let i = from; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code === 0x0a) return i + 1;
        if (code === 0x0d) return text.charCodeAt(i + 1) === 0x0a ? i + 2 : i + 1;
    }
    return -1;
}

/** Los nombres de PDF admiten escapes "#xx" ("/Fl#61teDecode"): pdf2json los resuelve, así que acá también. */
function decodeNameEscapes(text: string): string {
    return text.replace(/#([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** Encabezado zlib que pdf2json acepta en un stream FlateDecode (método 8, chequeo válido, sin diccionario). */
function isZlibHeader(data: Buffer): boolean {
    if (data.length < 2) return false;
    const [cmf, flg] = data;
    return (cmf & 0x0f) === 8 && ((cmf << 8) + flg) % 31 === 0 && (flg & 0x20) === 0;
}

interface Decoded {
    output: Buffer;
    /** Bytes de la entrada que se leyeron */
    consumed: number;
}

class TooLarge extends Error {}
class Damaged extends Error {}

/**
 * Inflado crudo como el de pdf2json: no verifica el checksum, tolera un stream cortado y se detiene solo
 * al terminar el último bloque. Se corta apenas pasa `allowed`, así que nunca infla más que eso.
 */
function inflate(data: Buffer, allowed: number): Decoded {
    try {
        // Con `info` devuelve también el motor, que dice cuántos bytes de entrada leyó (los tipos no lo contemplan)
        const { buffer, engine } = zlib.inflateRawSync(data.subarray(2), {
            info: true,
            maxOutputLength: allowed + 1,
            finishFlush: zlib.constants.Z_SYNC_FLUSH,
        } as zlib.ZlibOptions) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
        if (buffer.length > allowed) throw new TooLarge();
        return { output: buffer, consumed: 2 + engine.bytesWritten };
    } catch (error) {
        if (error instanceof TooLarge || (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw new TooLarge();
        // Un stream dañado se rechaza: lo que alcanzó a inflar antes del error no se puede medir
        throw new Damaged();
    }
}

const TILDE = 0x7e;
const LOWER_Z = 0x7a;
const isPdfSpace = (byte: number) => byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09 || byte === 0x0c || byte === 0x00;

/** ASCII85 como pdf2json: hasta "~" o el final, ignorando espacios; cualquier otro byte cuenta como dígito. */
function decodeAscii85(data: Buffer): Decoded {
    const output: number[] = [];
    const group: number[] = [];
    let i = 0;
    for (; i < data.length; i++) {
        const byte = data[i];
        if (byte === TILDE) break;
        if (isPdfSpace(byte)) continue;
        if (byte === LOWER_Z && group.length === 0) {
            output.push(0, 0, 0, 0);
            continue;
        }
        group.push(byte - 0x21);
        if (group.length === 5) {
            let value = 0;
            for (const digit of group) value = value * 85 + digit;
            output.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
            group.length = 0;
        }
    }
    if (group.length > 1) {
        const size = group.length - 1;
        while (group.length < 5) group.push(84);
        let value = 0;
        for (const digit of group) value = value * 85 + digit;
        for (let k = 0; k < size; k++) output.push((value >>> (24 - 8 * k)) & 0xff);
    }
    return { output: Buffer.from(output), consumed: i };
}

/** ASCIIHex como pdf2json: hasta ">" o el final, ignorando lo que no sea un dígito hexadecimal. */
function decodeAsciiHex(data: Buffer): Decoded {
    const output: number[] = [];
    let high = -1;
    let i = 0;
    for (; i < data.length; i++) {
        const byte = data[i];
        if (byte === 0x3e) break;
        const nibble = byte >= 0x30 && byte <= 0x39 ? byte - 0x30
            : byte >= 0x41 && byte <= 0x46 ? byte - 0x37
            : byte >= 0x61 && byte <= 0x66 ? byte - 0x57
            : -1;
        if (nibble < 0) continue;
        if (high < 0) high = nibble;
        else {
            output.push((high << 4) | nibble);
            high = -1;
        }
    }
    if (high >= 0) output.push(high << 4);
    return { output: Buffer.from(output), consumed: i };
}

/**
 * Revisa un PDF antes de pasárselo a pdf2json.
 * Los diccionarios van siempre sin comprimir: un PDF cifrado no se puede medir (habría que descifrar los
 * datos) y LZW o RunLength no se miden acá, así que se rechazan.
 * Los datos de cada stream no se miden por lo que diga su diccionario (/Length, /Filter o "endstream" se
 * pueden falsear) sino por cómo empiezan: lo que tiene encabezado zlib se infla con un tope duro, y si el
 * PDF usa ASCII85 o ASCIIHex también se decodifica eso; cada resultado se vuelve a mirar por si trae otra capa.
 * Todo lo inflado suma contra PDF_LIMITS.maxTotalBytes, y lo leído contra un tope proporcional al archivo,
 * así ni un stream escondido dentro de otro ni miles de streams superpuestos hacen el trabajo ilimitado.
 */
export function inspectPdf(buffer: Buffer): PdfCheck {
    if (!buffer.subarray(0, 1024).includes("%PDF-")) return INVALID;

    const names = decodeNameEscapes(buffer.toString("latin1"));
    if (/\/Encrypt(?![A-Za-z0-9])/.test(names)) return ENCRYPTED;
    if (UNMEASURED_FILTER.test(names) || INDIRECT_FILTER.test(names)) return UNSUPPORTED;
    const usesAscii85 = ASCII85_FILTER.test(names);
    const usesAsciiHex = ASCIIHEX_FILTER.test(names);

    // En un PDF legítimo cada stream se lee una vez: lo leído en total no pasa del tamaño del archivo
    let readBudget = 4 * buffer.length + 1024 * 1024;
    let totalBytes = 0;
    let streams = 0;

    /** Decodifica `data` capa por capa mientras parezca comprimido; devuelve false si no era nada. */
    const measure = (data: Buffer, depth: number): boolean => {
        let decoded: Decoded | null = null;
        if (isZlibHeader(data)) decoded = inflate(data, PDF_LIMITS.maxTotalBytes - totalBytes);
        else if (usesAscii85) decoded = decodeAscii85(data);
        else if (usesAsciiHex) decoded = decodeAsciiHex(data);
        if (!decoded) return false;

        readBudget -= decoded.consumed;
        totalBytes += decoded.output.length;
        if (readBudget < 0 || totalBytes > PDF_LIMITS.maxTotalBytes) throw new TooLarge();
        if (depth < PDF_LIMITS.maxDepth) measure(decoded.output, depth + 1);
        return true;
    };

    try {
        const text = buffer.toString("latin1");
        let dataStart = 0;
        for (const match of text.matchAll(STREAM_KEYWORD)) {
            const afterKeyword = (match.index ?? 0) + match[0].length;
            // Otro "stream" en el mismo renglón abre los mismos datos, que ya se midieron
            if (afterKeyword < dataStart) continue;
            dataStart = nextLineStart(text, afterKeyword);
            // Sin otro renglón no hay datos, ni para esta palabra ni para las que sigan
            if (dataStart < 0) break;
            if (measure(buffer.subarray(dataStart), 0)) streams++;
        }
    } catch (error) {
        if (error instanceof TooLarge) return TOO_LARGE;
        if (error instanceof Damaged) return INVALID;
        throw error;
    }

    return { ok: true, streams, totalBytes };
}
