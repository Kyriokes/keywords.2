import * as XLSX from "xlsx";
import type { JobApplication } from "@/store/applicationStore";
import { APPLICATION_STATUSES } from "@/lib/validation";

const VALID_APPLICATION_STATUSES = new Set<string>(APPLICATION_STATUSES);
/** Estados de la cola de postulación asistida. */
const QUEUE_STATUSES = new Set(["READY", "APPROVED", "NEEDS_USER"]);

/** Un CV como se guarda en el respaldo. */
export interface BackupCv {
    name: string;
    text: string;
    keywords: string[];
    isPrimary?: boolean;
    language?: string | null;
    fileUrl?: string | null;
    filePath?: string | null;
}

/** Un CV leído de un respaldo: lo que se puede volver a cargar. Los respaldos viejos no traen el nombre. */
export interface ImportedCv {
    name?: string;
    text: string;
    keywords: string[];
    isPrimary: boolean;
}

/** Una postulación leída de un respaldo. */
export interface ImportedApplication extends JobApplication {
    /** Estaba en la cola y vuelve como guardada (ver `importedStatus`). */
    leftQueue: boolean;
    /** Estaba aprobada y vuelve a la cola pendiente de aprobación (ver `importedStatus`). */
    needsApproval?: boolean;
}

export interface ImportedBackup {
    applications: ImportedApplication[];
    /** Todos los CV del archivo, el activo primero. */
    cvs: ImportedCv[];
}

type SheetRow = Record<string, unknown>;
type CellValue = string | number | boolean | undefined;

/** Máximo de caracteres de una celda de Excel: con uno más, la librería se niega a escribir el archivo. */
const MAX_CELL_CHARS = 32_767;

// Una celda puede venir como texto, número o vacía según cómo se guardó el archivo
function cellText(value: unknown): string {
    return value === undefined || value === null ? "" : String(value);
}

// Excel lee "_x0041_" dentro de un texto como la letra A. El "_" que abre algo así se escribe con su propio
// código, que al leer el archivo vuelve a ser un "_": sin esto, un texto con esa forma volvía cambiado.
const CODE_LOOKALIKE = /_(?=x[0-9a-f]{4}_)/gi;
const ESCAPED_UNDERSCORE = "_x005F_";
// Lo que no se puede repartir entre dos celdas: un "_" escapado y las dos mitades de un emoji
const UNIT = /_x005F_|[\uD800-\uDBFF][\uDC00-\uDFFF]|[^]/g;

/** Deja un texto listo para escribir: escapado y partido en tramos que entran cada uno en una celda. */
function splitForCells(text: string): string[] {
    const escaped = text.replace(CODE_LOOKALIKE, ESCAPED_UNDERSCORE);
    if (escaped.length <= MAX_CELL_CHARS) return [escaped];

    const parts: string[] = [];
    let start = 0;
    let end = 0;
    for (const [unit] of escaped.matchAll(UNIT)) {
        if (end + unit.length - start > MAX_CELL_CHARS) {
            parts.push(escaped.slice(start, end));
            start = end;
        }
        end += unit.length;
    }
    parts.push(escaped.slice(start));
    return parts;
}

/** Columna donde sigue un texto que no entró en una celda: "Notes", "Notes (2)", "Notes (3)"... */
const continuation = (header: string, part: number) => (part === 0 ? header : `${header} (${part + 1})`);

/**
 * Arma una hoja con las columnas en el orden de `headers`. Un texto más largo que una celda sigue en
 * columnas de continuación al lado de la suya, así ninguna fila impide generar el archivo ni se recorta.
 */
function sheetFromRows(headers: string[], rows: Array<Record<string, CellValue>>, widths: Record<string, number> = {}): XLSX.WorkSheet {
    const cellsPerColumn = new Map(headers.map((header) => [header, 1]));
    const spread = rows.map((row) => {
        const cells: Record<string, CellValue> = {};
        for (const header of headers) {
            const value = row[header];
            if (typeof value !== "string") {
                cells[header] = value;
                continue;
            }
            const parts = splitForCells(value);
            parts.forEach((part, index) => {
                cells[continuation(header, index)] = part;
            });
            cellsPerColumn.set(header, Math.max(cellsPerColumn.get(header) ?? 1, parts.length));
        }
        return cells;
    });
    // Cada columna, repetida tantas veces como celdas necesita
    const columns = headers.flatMap((name) => Array.from({ length: cellsPerColumn.get(name) ?? 1 }, (_, index) => ({ name, index })));
    const sheet = XLSX.utils.json_to_sheet(spread, { header: columns.map(({ name, index }) => continuation(name, index)) });
    if (Object.keys(widths).length > 0) sheet["!cols"] = columns.map(({ name }) => ({ wch: widths[name] ?? 30 }));
    return sheet;
}

/** Texto de una columna junto con el de sus columnas de continuación. */
function joinedText(row: SheetRow, header: string): string {
    let text = cellText(row[header]);
    for (let part = 1; Object.hasOwn(row, continuation(header, part)); part++) {
        text += cellText(row[continuation(header, part)]);
    }
    return text;
}

const APPLICATION_HEADERS = [
    "Id",
    "Date",
    "Link",
    "Job Title",
    "Job Description",
    "Status",
    "Detected Words",
    "Company",
    "Apply URL",
    "Apply Mode",
    "Source",
    "Match",
    "Position",
    "Role",
    "Seniority",
    "Provider",
    "Notes",
    "Skip Reason",
    "Skip Detail",
];

const CV_HEADERS = ["Name", "Active", "Language", "File URL", "File Path", "Keywords", "Text"];

// Cada keyword en su renglón dentro de la celda: una keyword puede traer comas
const KEYWORD_SEPARATOR = "\n";

/**
 * Las keywords de una postulación para su celda, una por renglón. Una sola con coma lleva el separador al final:
 * sin ningún salto, la celda se lee como un respaldo viejo, separado por comas.
 */
function keywordsCell(words: string[]): string {
    const cell = words.join(KEYWORD_SEPARATOR);
    return words.length === 1 && cell.includes(",") ? cell + KEYWORD_SEPARATOR : cell;
}

/** Las keywords de una celda: una por renglón, o separadas por comas en los respaldos anteriores. */
function keywordsFrom(cell: string): string[] {
    return cell.split(cell.includes(KEYWORD_SEPARATOR) ? KEYWORD_SEPARATOR : ",").map((s) => s.trim()).filter(Boolean);
}

function normalizeImportedStatus(value: unknown): string {
    if (typeof value !== "string") return "APPLIED";
    const normalized = value.trim().toUpperCase();
    if (VALID_APPLICATION_STATUSES.has(normalized)) return normalized;
    if (normalized === "ENVIADA") return "APPLIED";
    if (normalized === "ENTREVISTA") return "INTERVIEW";
    if (normalized === "GUARDADA") return "SAVED";
    if (normalized === "RECHAZADA") return "REJECTED";
    return "APPLIED";
}

/**
 * Estado con el que vuelve una fila. Lo que estaba en la cola sigue en la cola solo si el archivo dice que
 * el formulario lo completa el agente y trae un link para abrir; si no (un respaldo viejo, una oferta que
 * enviaba el usuario a mano) vuelve como guardada, que desde ahí se puede mandar a la cola de nuevo.
 * Una aprobada vuelve lista para aprobar (READY): la aprobación es de cuando se hizo el respaldo (quizás ya se
 * envió después) y el archivo no dice quién la dio, así que el agente no la toma hasta que el usuario la
 * apruebe otra vez.
 */
function importedStatus(row: SheetRow): string {
    const status = normalizeImportedStatus(row["Status"]);
    if (!QUEUE_STATUSES.has(status)) return status;
    const agentForm = cellText(row["Apply Mode"]).trim().toUpperCase() === "EXTERNAL_FORM";
    const hasLink = !!(cellText(row["Link"]).trim() || cellText(row["Apply URL"]).trim());
    if (!agentForm || !hasLink) return "SAVED";
    return status === "APPROVED" ? "READY" : status;
}

const isActive = (value: unknown) => value === true || /^(true|verdadero|s[ií]|yes|1)$/i.test(cellText(value).trim());

/** Arma el libro del respaldo: todas las postulaciones con sus columnas, el ranking de keywords y todos los CV. */
export function buildBackupWorkbook(applications: JobApplication[], cvs: BackupCv[]): XLSX.WorkBook {
    const wb = XLSX.utils.book_new();
    const appsData = applications.map((app) => ({
        Id: app.id,
        Date: app.date,
        Link: app.link,
        "Job Title": app.jobTitle,
        "Job Description": app.jobDescription,
        Status: app.status || "APPLIED",
        "Detected Words": keywordsCell(app.detectedWords),
        Company: app.company,
        "Apply URL": app.applyUrl,
        "Apply Mode": app.applyMode,
        Source: app.source,
        Match: app.score,
        Position: app.positionId,
        Role: app.role,
        Seniority: app.seniority,
        Provider: app.provider,
        Notes: app.notes,
        "Skip Reason": app.skipReason,
        "Skip Detail": app.skipDetail,
    }));
    XLSX.utils.book_append_sheet(wb, sheetFromRows(APPLICATION_HEADERS, appsData), "Job Applications");

    const activeCv = cvs.find((cv) => cv.isPrimary) ?? cvs[0];
    const frequencyMap = new Map<string, number>();
    applications.forEach((app) => {
        app.detectedWords.forEach((word) => {
            frequencyMap.set(word, (frequencyMap.get(word) || 0) + 1);
        });
    });
    const cvSet = new Set((activeCv?.keywords ?? []).map((w) => w.toLowerCase()));
    const rankingData = Array.from(frequencyMap.entries())
        .map(([Keyword, Count]) => ({
            Keyword,
            Count,
            Check: cvSet.has(Keyword.toLowerCase())
        }))
        .sort((a, b) => b.Count - a.Count);
    const wsRanking = XLSX.utils.json_to_sheet(rankingData);
    XLSX.utils.book_append_sheet(wb, wsRanking, "Keyword Ranking");

    const cvRows = cvs.map((cv) => ({
        Name: cv.name,
        Active: cv === activeCv,
        Language: cv.language ?? undefined,
        "File URL": cv.fileUrl ?? undefined,
        "File Path": cv.filePath ?? undefined,
        Keywords: cv.keywords.join(KEYWORD_SEPARATOR),
        Text: cv.text,
    }));
    XLSX.utils.book_append_sheet(wb, sheetFromRows(CV_HEADERS, cvRows, { Text: 100 }), "CVs");

    return wb;
}

// Los textos van a la tabla de textos del libro y no dentro de cada celda: escritos en la celda, la librería
// los decodifica dos veces al leerlos y un "&amp;" pegado en una descripción volvía como "&"
const WRITE_OPTIONS = { bookType: "xlsx", bookSST: true } as const;

/** El archivo del respaldo, en memoria. */
export function backupToBytes(applications: JobApplication[], cvs: BackupCv[]): ArrayBuffer {
    return XLSX.write(buildBackupWorkbook(applications, cvs), { ...WRITE_OPTIONS, type: "array" });
}

export function exportToExcel(applications: JobApplication[], cvs: BackupCv[]) {
    XLSX.writeFile(buildBackupWorkbook(applications, cvs), `Keywords_${new Date().toISOString().split("T")[0]}.xlsx`, WRITE_OPTIONS);
}

/** CV de un respaldo del formato anterior: una hoja "CV" con las keywords del CV activo y su texto. */
function legacyCv(sheet: XLSX.WorkSheet | undefined): ImportedCv[] {
    const rows = sheet ? XLSX.utils.sheet_to_json<SheetRow>(sheet) : [];
    const keywords = rows
        .map((row) => row["words"])
        .filter((w): w is string => typeof w === "string" && w.trim().length > 0);
    const rawText = rows.find((row) => typeof row["raw text"] === "string")?.["raw text"];
    const text = typeof rawText === "string" ? rawText : "";
    return keywords.length > 0 || text ? [{ name: undefined, text, keywords, isPrimary: true }] : [];
}

export async function importFromExcel(file: File): Promise<ImportedBackup> {
    const data = await file.arrayBuffer();
    const wb = XLSX.read(data);

    const wsApps = wb.Sheets["Job Applications"];
    const appsJson = wsApps ? XLSX.utils.sheet_to_json<SheetRow>(wsApps) : [];
    const applications: ImportedApplication[] = appsJson.map((row) => {
        const status = importedStatus(row);
        return {
            id: cellText(row["Id"]) || `imported-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
            date: cellText(row["Date"]) || new Date().toISOString().split("T")[0],
            jobTitle: cellText(row["Job Title"]) || "Sin Título",
            jobDescription: joinedText(row, "Job Description"),
            link: cellText(row["Link"]) || undefined,
            status,
            detectedWords: keywordsFrom(joinedText(row, "Detected Words")),
            positionId: cellText(row["Position"]) || undefined,
            company: cellText(row["Company"]) || undefined,
            applyUrl: cellText(row["Apply URL"]) || undefined,
            leftQueue: status === "SAVED" && status !== normalizeImportedStatus(row["Status"]),
            needsApproval: status === "READY" && normalizeImportedStatus(row["Status"]) === "APPROVED",
        };
    });

    const wsCvs = wb.Sheets["CVs"];
    const cvs: ImportedCv[] = wsCvs
        ? XLSX.utils.sheet_to_json<SheetRow>(wsCvs).map((row) => ({
              name: cellText(row["Name"]).trim() || undefined,
              text: joinedText(row, "Text"),
              keywords: joinedText(row, "Keywords").split(KEYWORD_SEPARATOR).map((s) => s.trim()).filter(Boolean),
              isPrimary: isActive(row["Active"]),
          }))
        : legacyCv(wb.Sheets["CV"]);
    // El activo primero: al cargarlos en un perfil sin CV, el primero que entra queda como activo
    cvs.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));

    return { applications, cvs };
}
