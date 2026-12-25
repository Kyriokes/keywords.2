/**
 * Directorio de empresas con página de empleos en un ATS que se consulta, para seguirlas por nombre y para
 * escribirlas como las espera la API. Los datos (`src/data/employers.json`, ver THIRD_PARTY_NOTICES.md) pesan
 * más de 1 MB: se cargan una vez por proceso y solo en el servidor.
 */

import "server-only";

import { companyKey } from "./company";
import type { AtsBoard, AtsSource } from "./sources";

export interface Employer {
    source: AtsSource;
    board: string;
    name: string;
    /** Lo que se agrega a las empresas seguidas: "lever:despegar". */
    follow: string;
}

const MIN_QUERY = 2;
const MAX_QUERY = 120;
const DEFAULT_LIMIT = 10;

/** Minúsculas, sin acentos y con un solo espacio entre palabras. */
const fold = (text: string) =>
    text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const foldedByRows = new WeakMap<Employer[], string[]>();
/** Los nombres ya preparados para comparar: se hace una vez por lista, no en cada tecla. */
function foldedNames(rows: Employer[]): string[] {
    let names = foldedByRows.get(rows);
    if (!names) foldedByRows.set(rows, (names = rows.map((row) => fold(row.name))));
    return names;
}

/** El carácter anterior no es letra ni número: ahí empieza una palabra. */
const WORD_CHAR = /[\p{L}\p{N}]/u;
function startsAWord(name: string, query: string): boolean {
    for (let at = name.indexOf(query, 1); at !== -1; at = name.indexOf(query, at + 1)) {
        if (!WORD_CHAR.test(name[at - 1])) return true;
    }
    return false;
}

/**
 * Las empresas cuyo nombre coincide con lo escrito, sin mirar mayúsculas ni acentos: primero el nombre exacto,
 * después las que empiezan así, las que tienen una palabra que empieza así y las que lo contienen. Entre iguales,
 * el nombre más corto. Función pura; `rows` no tiene que cambiar después de la primera búsqueda.
 */
export function rankEmployers(rows: Employer[], query: string, limit = DEFAULT_LIMIT): Employer[] {
    const wanted = fold(query.slice(0, MAX_QUERY));
    if (wanted.length < MIN_QUERY) return [];
    const names = foldedNames(rows);
    const matches: { row: Employer; rank: number; name: string }[] = [];
    for (let i = 0; i < rows.length; i++) {
        const name = names[i];
        if (!name.includes(wanted)) continue;
        const rank = name === wanted ? 0 : name.startsWith(wanted) ? 1 : startsAWord(name, wanted) ? 2 : 3;
        matches.push({ row: rows[i], rank, name });
    }
    matches.sort(
        (a, b) =>
            a.rank - b.rank || a.name.length - b.name.length || a.name.localeCompare(b.name) || a.row.follow.localeCompare(b.row.follow)
    );
    return matches.slice(0, Math.max(0, limit)).map((match) => match.row);
}

interface Directory {
    rows: Employer[];
    byName: Map<string, Employer[]>;
    /** Cómo está escrita cada empresa, por "ats:empresa" en minúsculas. */
    spellings: Map<string, string[]>;
    /** Cómo se llama cada empresa, por la misma clave. */
    names: Map<string, string>;
}

function indexDirectory(data: string[][]): Directory {
    const rows: Employer[] = [];
    const byName = new Map<string, Employer[]>();
    const spellings = new Map<string, string[]>();
    const names = new Map<string, string>();
    const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
        const list = map.get(key);
        if (list) list.push(value);
        else map.set(key, [value]);
    };
    for (const [source, board, name] of data) {
        const row: Employer = { source: source as AtsSource, board, name, follow: `${source}:${board}` };
        rows.push(row);
        const key = companyKey(name);
        if (key) push(byName, key, row);
        const boardKey = `${source}:${board.toLowerCase()}`;
        push(spellings, boardKey, board);
        names.set(boardKey, name);
    }
    return { rows, byName, spellings, names };
}

let loading: Promise<Directory> | null = null;
function loadDirectory(): Promise<Directory> {
    loading ??= import("@/data/employers.json")
        .then((module) => indexDirectory(module.default.rows))
        .catch((error) => {
            loading = null; // la próxima vez se vuelve a intentar
            throw error;
        });
    return loading;
}

export async function searchEmployers(query: string, limit = DEFAULT_LIMIT): Promise<Employer[]> {
    return rankEmployers((await loadDirectory()).rows, query, limit);
}

/** Las empresas que se llaman así, con las mismas reglas con las que se comparan las de las ofertas. */
export async function employersByName(name: string): Promise<Employer[]> {
    const key = companyKey(name);
    return key ? [...((await loadDirectory()).byName.get(key) ?? [])] : [];
}

/** El nombre de la empresa de "ats:empresa" (sin mirar mayúsculas); null si no figura. */
export async function employerName(follow: string): Promise<string | null> {
    return (await loadDirectory()).names.get(follow.toLowerCase()) ?? null;
}

/**
 * La empresa escrita como la tiene el directorio, para las que se guardaron en minúsculas y la API distingue
 * mayúsculas. La identidad (`key`) no cambia. Solo se corrige lo escrito todo en minúsculas (sin contar el "@eu"):
 * si tiene alguna mayúscula la escribió así alguien, y el directorio puede tener la suya en minúsculas. También queda
 * como está si no figura, si hay más de una escritura posible o si el directorio no carga: esto nunca puede frenar
 * una búsqueda.
 */
export async function canonicalBoard(board: AtsBoard): Promise<AtsBoard> {
    const typed = board.board.replace(/@eu$/i, "");
    if (typed !== typed.toLowerCase()) return board;
    try {
        const known = (await loadDirectory()).spellings.get(board.key) ?? [];
        return known.length === 1 && known[0] !== board.board ? { ...board, board: known[0] } : board;
    } catch (error) {
        console.error("No se pudo leer el directorio de empresas", error);
        return board;
    }
}

/**
 * La otra escritura que tiene el directorio para esta empresa, para reintentar cuando la guardada da 404. null: no hay
 * otra. undefined: no se puede saber, porque hay más de una distinta o el directorio no carga.
 */
export async function otherSpelling(board: AtsBoard): Promise<AtsBoard | null | undefined> {
    try {
        const others = ((await loadDirectory()).spellings.get(board.key) ?? []).filter((known) => known !== board.board);
        if (others.length > 1) return undefined;
        return others.length === 1 ? { ...board, board: others[0] } : null;
    } catch (error) {
        console.error("No se pudo leer el directorio de empresas", error);
        return undefined;
    }
}
