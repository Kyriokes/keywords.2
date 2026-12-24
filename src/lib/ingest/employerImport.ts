/**
 * Arma el directorio de empresas (`src/data/employers.json`) con las tres listas abiertas que lee
 * `scripts/import-employers.ts`. Funciones puras. Lo que traen las listas es texto de terceros.
 */

import { ATS_SOURCES, parseAtsBoard, type AtsSource } from "./sources";

/** [ats, empresa a pedir (Lever en Europa con "@eu"), nombre]. */
export type EmployerRow = [AtsSource, string, string];

/** Lo que se usa de una línea de `employers/boards/<ats>/<inicial>.ndjson` de career-ops. */
export interface CareerOpsRow {
    ats: string;
    board: string;
    name?: string;
    region?: string;
    retired?: boolean;
}

/** Una fila de `ats-companies/<ats>.csv` de ats-scrapers. */
export interface AtsScrapersRow {
    ats: string;
    slug: string;
    name: string;
    url: string;
}

const VALID_BOARD = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const MAX_NAME = 120;

const isAtsSource = (value: string): value is AtsSource => (ATS_SOURCES as readonly string[]).includes(value);

/** El nombre en una sola línea, sin caracteres de control ni invisibles y con tope; si queda vacío, la empresa. */
export function cleanName(name: string | null | undefined, board: string): string {
    const clean = (name ?? "")
        .replace(/\s+/g, " ")
        .replace(/[\p{Cc}\p{Cf}]/gu, "")
        .replace(/ {2,}/g, " ")
        .trim();
    // Por caracteres enteros: cortar en el medio de un emoji deja medio código
    let capped = "";
    for (const char of clean) {
        if (capped.length + char.length > MAX_NAME) break;
        capped += char;
    }
    return capped.trim() || board.replace(/@eu$/i, "");
}

/** CSV con comillas (RFC 4180): cada línea, incluida la del encabezado, como lista de campos. */
function csvRecords(text: string): string[][] {
    const records: string[][] = [[""]];
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        const record = records[records.length - 1];
        if (quoted) {
            if (char !== '"') record[record.length - 1] += char;
            else if (text[i + 1] === '"') record[record.length - 1] += text[i++];
            else quoted = false;
        } else if (char === '"') quoted = true;
        else if (char === ",") record.push("");
        else if (char === "\n") records.push([""]);
        else if (char !== "\r") record[record.length - 1] += char;
    }
    return records.filter((record) => record.length > 1 || record[0]);
}

/** Las filas de un CSV como objetos, con la primera línea como nombres de columna. */
export function parseCsv(text: string): Record<string, string>[] {
    const [header, ...rows] = csvRecords(text);
    return rows.map((row) => Object.fromEntries(header.map((column, i) => [column, row[i] ?? ""])));
}

const ATS_SCRAPERS_COLUMNS = ["name", "slug", "url"];

/** Un `ats-companies/<ats>.csv`. Falla si le falta una columna: seguir de largo metería empresas "undefined". */
export function parseAtsScrapersCsv(ats: string, text: string): AtsScrapersRow[] {
    const header = csvRecords(text)[0] ?? [];
    const missing = ATS_SCRAPERS_COLUMNS.filter((column) => !header.includes(column));
    if (missing.length) throw new Error(`Al encabezado de ${ats}.csv le faltan columnas: ${missing.join(", ")}`);
    return parseCsv(text).map(({ name, slug, url }) => ({ ats, name, slug, url }));
}

const HIRINGROOM_LINK = /\[([^\]\n]{1,200})\]\(https:\/\/([a-z0-9.-]{1,100})\.hiringroom\.com\/jobs\/?\)/gi;

/** Empresas del README que no se sugieren, y por qué. */
const HIRINGROOM_EXCLUDED = new Map([
    ["kpmg", "portal apagado: /jobs y cada aviso dan 404, aunque el paginador siga listando (visto el 2026-12-24)"],
]);

/** Los portales de HiringRoom del README de portales-empleo, con su nombre. Un micrositio es otra lista: no entra. */
export function parsePortalesEmpleo(readme: string): EmployerRow[] {
    return Array.from(readme.matchAll(HIRINGROOM_LINK)).flatMap(([, name, company]): EmployerRow[] => {
        const board = parseAtsBoard(`hiringroom:${company}`);
        return board && !HIRINGROOM_EXCLUDED.has(board.board) ? [[board.source, board.board, name]] : [];
    });
}

function decode(value: string): string | null {
    try {
        return decodeURIComponent(value);
    } catch {
        return null;
    }
}

const lastSegment = (path: string) => path.split("/").filter(Boolean).pop() ?? "";

/** La empresa de una fila de ats-scrapers, o null si no se puede pedir. */
function atsScrapersBoard({ ats, slug, url }: AtsScrapersRow): string | null {
    let link: URL | null = null;
    try {
        link = new URL(url);
    } catch {}
    // En las de Lever en Europa el slug viene como link entero
    const board = decode(/^https:\/\//i.test(slug) && link ? lastSegment(link.pathname) : slug);
    if (!board || !VALID_BOARD.test(board)) return null;
    // La lista pasa a minúsculas algunos slugs que el link conserva como los escribe la empresa
    const linked = link ? decode(lastSegment(link.pathname)) : null;
    const cased = linked && linked.toLowerCase() === board.toLowerCase() ? linked : board;
    return ats === "lever" && link?.hostname === "jobs.eu.lever.co" ? `${cased}@eu` : cased;
}

export interface Discarded {
    /** Retiradas por career-ops. */
    retired: number;
    /** De ats-scrapers, que career-ops tiene retiradas. */
    retiredElsewhere: number;
    /** La empresa no tiene la forma que acepta `parseAtsBoard`. */
    invalid: number;
    /** Ya estaban, en la misma lista o en la de career-ops. */
    repeated: number;
    /** De un ATS que todavía no se consulta. */
    otherAts: number;
}

/**
 * Junta las listas, ordenadas por ATS y empresa. Si una empresa está en las dos primeras, queda la fila de career-ops,
 * que conserva las mayúsculas. Una retirada por career-ops (cerró, o la empresa pidió salir) no vuelve a entrar
 * por la otra lista. `hiringRoom` son los portales de HiringRoom, que no están en ninguna de las dos.
 */
export function buildDirectory(
    careerOps: CareerOpsRow[],
    atsScrapers: AtsScrapersRow[],
    hiringRoom: EmployerRow[] = []
): { rows: EmployerRow[]; discarded: Discarded } {
    const discarded: Discarded = { retired: 0, retiredElsewhere: 0, invalid: 0, repeated: 0, otherAts: 0 };
    const rows: EmployerRow[] = [];
    const exact = new Set<string>();
    const taken = new Set<string>(); // en minúsculas
    const retired = new Set<string>(); // en minúsculas
    const add = (source: AtsSource, board: string, name: string) => {
        exact.add(`${source}:${board}`);
        taken.add(`${source}:${board}`.toLowerCase());
        rows.push([source, board, cleanName(name, board)]);
    };

    for (const row of careerOps) {
        const { ats } = row;
        if (!isAtsSource(ats)) {
            discarded.otherAts++;
            continue;
        }
        const board = ats === "lever" && row.region === "eu" ? `${row.board}@eu` : row.board;
        if (row.retired) {
            discarded.retired++;
            retired.add(`${ats}:${board}`.toLowerCase());
        } else if (!VALID_BOARD.test(row.board)) discarded.invalid++;
        else if (exact.has(`${ats}:${board}`)) discarded.repeated++;
        else add(ats, board, row.name ?? "");
    }

    for (const row of atsScrapers) {
        const { ats } = row;
        if (!isAtsSource(ats)) {
            discarded.otherAts++;
            continue;
        }
        const board = atsScrapersBoard(row);
        const key = `${ats}:${board}`.toLowerCase();
        if (!board) discarded.invalid++;
        else if (taken.has(key)) discarded.repeated++;
        else if (retired.has(key)) discarded.retiredElsewhere++;
        else add(ats, board, row.name);
    }

    for (const [ats, board, name] of hiringRoom) {
        if (taken.has(`${ats}:${board}`)) discarded.repeated++;
        else add(ats, board, name);
    }

    const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    rows.sort((a, b) => compare(a[0], b[0]) || compare(a[1], b[1]));
    return { rows, discarded };
}

/** El JSON con una fila por línea, para que los cambios se lean en un diff. */
export function serializeDirectory(version: Record<string, string>, rows: EmployerRow[]): string {
    return `{"version":${JSON.stringify(version)},"rows":[\n${rows.map((row) => JSON.stringify(row)).join(",\n")}\n]}\n`;
}
