export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Leer un CV lleva segundos. El lector de PDF y el de DOCX no se pueden cancelar: si uno se traba,
// la plataforma corta la función al llegar a este tope en vez de dejarla ocupada el máximo del plan
export const maxDuration = 30;

import { NextRequest, NextResponse } from 'next/server';
import mammoth from 'mammoth';
import { auth } from '@/auth';
import { isRateLimitedShared } from '@/lib/rateLimit';
import { detectKeywords } from '@/lib/keywords/dictionary';
import { withTimeout } from '@/lib/timeout';
import { LIMITS } from '@/lib/validation';
import { inspectDocxZip } from './docxGuard';
import { inspectPdf, type PdfCheck } from './pdfGuard';

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB
// El archivo más el envoltorio del formulario
const MAX_BODY_SIZE = MAX_FILE_SIZE + 1024 * 1024;
const MAX_UPLOADS_PER_MINUTE = 10;
// Un PDF o DOCX malformado puede dejar al lector trabado: pasado este tiempo se responde con error
const PARSE_TIMEOUT_MS = 20_000;

// Forma mínima de lo que usamos de pdf2json (el módulo se resuelve distinto según ESM/CJS)
interface PdfTextRun { T?: string }
interface PdfText { x?: number; y?: number; R?: PdfTextRun[] }
interface PdfPage { Texts?: PdfText[] }
interface PdfData { Pages?: PdfPage[] }
interface PdfParser {
    on(event: 'pdfParser_dataReady', handler: (data: PdfData) => void): void;
    on(event: 'pdfParser_dataError', handler: (err: { parserError?: unknown }) => void): void;
    parseBuffer(buffer: Buffer): void;
}

// Reconstrucción robusta de texto desde pdf2json (todas las páginas, todos los runs)
async function parsePdfWithPdf2json(buffer: Buffer): Promise<{ text: string; pagesCount: number }> {
    const mod: unknown = await import('pdf2json');
    const PDFParser = ((mod as { default?: unknown }).default || mod) as new () => PdfParser;
    const parser = new PDFParser();

    return await new Promise((resolve, reject) => {
        parser.on('pdfParser_dataReady', (data) => {
            const pages = Array.isArray(data?.Pages) ? data.Pages : [];
            const pageTexts = pages.map((p) => {
                const texts = Array.isArray(p?.Texts) ? p.Texts : [];
                const items = texts.map((t) => {
                    const runs = Array.isArray(t?.R) ? t.R : [];
                    const str = runs
                        .map((r) => {
                            const raw = r?.T || '';
                            try {
                                return decodeURIComponent(raw);
                            } catch {
                                return raw;
                            }
                        })
                        .join('');
                    const x = typeof t?.x === 'number' ? t.x : 0;
                    const y = typeof t?.y === 'number' ? t.y : 0;
                    return { x, y, str };
                });

                // Agrupar por línea usando y redondeado, ordenar por x y concatenar con espacios por gaps
                const rows = new Map<number, Array<{ x: number; str: string }>>();
                for (const it of items) {
                    const yKey = Math.round(it.y * 10); // tolerancia de línea
                    const arr = rows.get(yKey) || [];
                    arr.push({ x: it.x, str: it.str });
                    rows.set(yKey, arr);
                }
                const gapThreshold = 1.2; // espacio cuando hay salto significativo en x
                const lines = Array.from(rows.entries())
                    .sort((a, b) => a[0] - b[0])
                    .map(([, row]) => {
                        row.sort((a, b) => a.x - b.x);
                        let line = '';
                        let prevX: number | null = null;
                        for (const token of row) {
                            if (prevX !== null && token.x - prevX > gapThreshold) {
                                line += ' ';
                            }
                            line += token.str;
                            prevX = token.x;
                        }
                        return line;
                    });

                return lines.join('\n');
            });

            const combined = pageTexts.join('\n');
            resolve({ text: combined, pagesCount: pages.length || 0 });
        });
        parser.on('pdfParser_dataError', (err) => reject(err?.parserError || err));
        parser.parseBuffer(buffer);
    });
}

const PDF_REJECTIONS: Record<Exclude<PdfCheck, { ok: true }>['reason'], string> = {
    invalid: 'No se pudo leer el archivo. Verificá que sea un PDF válido.',
    encrypted: 'El PDF tiene contraseña o restricciones. Guardalo de nuevo sin protección o subilo como DOCX.',
    unsupported: 'El PDF usa una compresión antigua que no podemos leer. Exportalo de nuevo o subilo como DOCX.',
    'too-large': 'El contenido del PDF es demasiado grande para ser un CV. Exportalo de nuevo sin imágenes pesadas o subilo como DOCX.',
};

/**
 * Lee el cuerpo hasta `limit` bytes y ahí corta. El tamaño declarado lo escribe quien manda el pedido
 * (y puede faltar), así que no alcanza para decidir cuánto se guarda en memoria. Devuelve null si se pasa.
 */
async function readBodyCapped(req: Request, limit: number): Promise<Buffer | null> {
    const reader = req.body?.getReader();
    if (!reader) return Buffer.alloc(0);

    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
            await reader.cancel().catch(() => undefined);
            return null;
        }
        chunks.push(value);
    }
    return Buffer.concat(chunks);
}

function tooLargeResponse() {
    return NextResponse.json(
        { error: 'El archivo es demasiado grande. El límite es de 5MB.' },
        { status: 413 }
    );
}

export async function POST(req: NextRequest) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        if (await isRateLimitedShared(`parse-cv:${session.user.id}`, MAX_UPLOADS_PER_MINUTE, 60_000)) {
            return NextResponse.json(
                { error: 'Demasiados archivos en poco tiempo. Esperá un minuto e intentá de nuevo.' },
                { status: 429 }
            );
        }

        const contentType = req.headers.get('content-type') || '';

        if (!contentType.includes('multipart/form-data')) {
            return NextResponse.json({ error: 'Invalid content type' }, { status: 400 });
        }

        // Corte temprano por tamaño declarado, antes de leer el cuerpo completo en memoria
        if (Number(req.headers.get('content-length')) > MAX_BODY_SIZE) {
            return tooLargeResponse();
        }

        const body = await readBodyCapped(req, MAX_BODY_SIZE);
        if (!body) {
            return tooLargeResponse();
        }
        // El formulario se arma con lo ya leído; el encabezado trae el separador de las partes
        const formData = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData();
        const file = formData.get('file');

        if (!(file instanceof File)) {
            return NextResponse.json({ error: 'Invalid file' }, { status: 400 });
        }

        if (file.size > MAX_FILE_SIZE) {
            return tooLargeResponse();
        }

        const ab = await file.arrayBuffer();
        const buffer = Buffer.from(ab);
        const fileType = file.name.split('.').pop()?.toLowerCase();
        let text = '';

        if (fileType === 'pdf') {
            if (buffer.length === 0) {
                return NextResponse.json({ error: 'Empty PDF payload' }, { status: 400 });
            }
            // pdf2json infla cada stream entero en memoria y sin tope: se revisa antes cuánto ocupa de verdad
            const check = inspectPdf(buffer);
            if (!check.ok) {
                return NextResponse.json({ error: PDF_REJECTIONS[check.reason] }, { status: 400 });
            }
            const { text: rawText } = await withTimeout(parsePdfWithPdf2json(buffer), PARSE_TIMEOUT_MS, 'El lector de PDF');
            text = rawText
                .replace(/\n\s*\n/g, '\n')
                .replace(/[ \t]+/g, ' ');
        } else if (fileType === 'docx') {
            // mammoth descomprime el DOCX entero en memoria: se revisa antes cuánto ocupa de verdad
            const check = inspectDocxZip(buffer);
            if (!check.ok) {
                const error = check.reason === 'invalid'
                    ? 'No se pudo leer el archivo. Verificá que sea un DOCX válido.'
                    : 'El contenido del DOCX es demasiado grande para ser un CV. Guardalo de nuevo sin imágenes pesadas e intentá otra vez.';
                return NextResponse.json({ error }, { status: 400 });
            }
            const result = await withTimeout(mammoth.extractRawText({ buffer }), PARSE_TIMEOUT_MS, 'El lector de DOCX');
            text = result.value;
        } else {
            return NextResponse.json(
                { error: 'Unsupported file format. Please upload PDF or DOCX.' },
                { status: 400 }
            );
        }

        // Más texto del que se puede guardar: se rechaza acá, antes de recorrerlo entero y de devolverlo
        if (text.length > LIMITS.cvText) {
            return NextResponse.json(
                { error: `El texto del CV supera el máximo de ${LIMITS.cvText} caracteres. Subí una versión más corta.` },
                { status: 400 }
            );
        }

        // Vista previa de lo que el diccionario reconoce; al guardar, el servidor lo recalcula desde el texto
        const keywords = (await detectKeywords(text)).map((keyword) => keyword.name);

        return NextResponse.json({ text, keywords });

    } catch (error) {
        console.error('Error parsing CV:', error);
        return NextResponse.json(
            { error: 'No se pudo leer el archivo. Verificá que sea un PDF o DOCX válido.' },
            { status: 500 }
        );
    }
}
