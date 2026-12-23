/**
 * Empresas para seguir sugeridas a partir de los links de las ofertas del usuario: si una oferta
 * (o el formulario donde se postuló) está en la página de empleos de un ATS conocido, esa empresa
 * puede tener más vacantes. Funciones puras.
 */

import { parseAtsBoard, type AtsSource } from "./sources";

// Solo los dominios que leen las APIs de sources.ts. Greenhouse en Europa responde en la misma API que el resto;
// Lever usa otra, que se pide con "@eu" (ver abajo)
const ATS_HOSTS: [RegExp, AtsSource][] = [
    [/^(job-boards|boards)(\.eu)?\.greenhouse\.io$/, "greenhouse"],
    [/^jobs(\.eu)?\.lever\.co$/, "lever"],
    [/^jobs\.ashbyhq\.com$/, "ashby"],
    [/^apply\.workable\.com$/, "workable"],
    [/^jobs\.smartrecruiters\.com$/, "smartrecruiters"],
];

/** Primeros tramos de ruta que no son el nombre de una empresa ("/embed/job_app", el link corto "/j/..."). */
const NOT_A_BOARD = new Set(["embed", "j"]);

/** Páginas de Greenhouse para incrustar en otro sitio: la empresa va en ?for= ("/embed/job_app?for=acme"). */
const GREENHOUSE_EMBED = /^\/embed\/job_(app|board)\/?$/;

/** "https://jobs.lever.co/Expana/123" → "lever:Expana" (como está escrita en el link); null si el link no es de una página de empleos conocida. */
export function atsBoardFromUrl(url: string): string | null {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }
    const host = parsed.hostname.toLowerCase();
    const source = ATS_HOSTS.find(([pattern]) => pattern.test(host))?.[1];
    if (!source) return null;
    const embedded = source === "greenhouse" && GREENHOUSE_EMBED.test(parsed.pathname);
    const board = embedded ? parsed.searchParams.get("for") : parsed.pathname.split("/").filter(Boolean)[0];
    // La región la decide el dominio: un "@" que venga escrito en el link no es parte del nombre de una empresa
    if (!board || board.includes("@") || NOT_A_BOARD.has(board.toLowerCase())) return null;

    const region = host === "jobs.eu.lever.co" ? "@eu" : "";
    const valid = parseAtsBoard(`${source}:${board}${region}`);
    return valid ? `${valid.source}:${valid.board}` : null;
}

export interface BoardSuggestion {
    board: string;
    /** Ofertas del usuario que salieron de esa empresa. */
    offers: number;
}

/**
 * Empresas que aparecen en los links de las ofertas y que todavía no se siguen, de la que más
 * ofertas tiene a la que menos. Cada oferta puede traer varios links (publicación y formulario).
 */
export function suggestAtsBoards(offers: (string | null | (string | null)[])[], following: string[], max = 10): BoardSuggestion[] {
    const followed = new Set(following.map((board) => board.trim().toLowerCase()));
    // Por empresa sin mirar mayúsculas; se sugiere la primera escritura que aparece
    const counts = new Map<string, BoardSuggestion>();

    for (const offer of offers) {
        const links = (Array.isArray(offer) ? offer : [offer]).filter((link): link is string => !!link);
        const boards = new Map<string, string>();
        for (const link of links) {
            const board = atsBoardFromUrl(link);
            if (board && !boards.has(board.toLowerCase())) boards.set(board.toLowerCase(), board);
        }
        for (const [key, board] of boards) {
            if (followed.has(key)) continue;
            const suggestion = counts.get(key);
            if (suggestion) suggestion.offers++;
            else counts.set(key, { board, offers: 1 });
        }
    }

    return Array.from(counts.values())
        .sort((a, b) => b.offers - a.offers || a.board.localeCompare(b.board))
        .slice(0, max);
}
