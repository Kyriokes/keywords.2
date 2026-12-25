// Qué cambiaría al encender el match por requisitos (MATCH_BY_REQUIREMENTS), en pocos renglones para la terminal.
// Lo usa scripts/compare-match.ts. Funciones puras.
import { matchReaches, type OfferMatch } from "./match";

/** Una oferta con el match nuevo (`score`), el de siempre (`plain`) y el mínimo que se le pide para entrar a la cola. */
export interface ComparedOffer extends OfferMatch {
    company: string | null;
    title: string;
    minScore: number;
    /** Lo que se leyó en el aviso como obligatorio y como deseable: si se leyó mal, acá se nota. */
    required: string[];
    preferred: string[];
}

const MAX_CHANGES = 10;
const MAX_NAME = 60;
const MAX_TECHNOLOGIES = 12;

/** La empresa, el puesto y los nombres de tecnologías los escribieron otros: en un renglón, cortos y sin caracteres de control. */
const shortName = (text: string) => text.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, MAX_NAME);

function technologies(names: string[]): string {
    if (names.length === 0) return "ninguna";
    const rest = names.length - MAX_TECHNOLOGIES;
    return names.slice(0, MAX_TECHNOLOGIES).map(shortName).join(", ") + (rest > 0 ? ` y ${rest} más` : "");
}

const reaches = (score: number | null, minimum: number) => score !== null && score >= minimum;

export function compareMatches(offers: ComparedOffer[], autoApproveMinScore: number | null): string[] {
    const change = (offer: ComparedOffer) => (offer.score ?? 0) - (offer.plain ?? 0);
    const count = (test: (offer: ComparedOffer) => boolean) => offers.filter(test).length;
    const comparable = (offer: ComparedOffer) => offer.score !== null && offer.plain !== null;

    const lines = [
        `Suben: ${count((offer) => change(offer) > 0)} · bajan: ${count((offer) => change(offer) < 0)} · ` +
            `quedan igual: ${count((offer) => comparable(offer) && change(offer) === 0)} · ` +
            `sin tecnologías para comparar: ${count((offer) => !comparable(offer))}`,
        `Cola, por el match mínimo: entrarían ${count((offer) => reaches(offer.score, offer.minScore) && !reaches(offer.plain, offer.minScore))} (podrían ser más) · ` +
            `saldrían ${count((offer) => !reaches(offer.score, offer.minScore) && reaches(offer.plain, offer.minScore))}`,
    ];
    if (autoApproveMinScore === null) {
        lines.push("Aprobadas solas: ninguna, tenés apagada la aprobación automática.");
    } else {
        const minimum = (offer: ComparedOffer) => Math.max(autoApproveMinScore, offer.minScore);
        const today = (offer: ComparedOffer) => reaches(offer.plain, minimum(offer));
        const later = (offer: ComparedOffer) => matchReaches(offer, minimum(offer));
        lines.push(
            `Aprobadas solas, por el match (desde ${autoApproveMinScore}%): de más ${count((offer) => later(offer) && !today(offer))} · ` +
                `de menos ${count((offer) => today(offer) && !later(offer))}`
        );
    }

    const changed = offers
        .filter((offer) => comparable(offer) && change(offer) !== 0)
        .sort((a, b) => Math.abs(change(b)) - Math.abs(change(a)))
        .slice(0, MAX_CHANGES);
    if (changed.length) {
        lines.push("", "Los cambios más grandes (match de hoy → match nuevo):");
        for (const offer of changed) {
            const name = [offer.company, offer.title].map((text) => shortName(text ?? "")).filter(Boolean).join(" · ");
            lines.push(`- ${name}: ${offer.plain}% → ${offer.score}%`);
            lines.push(`  obligatorias: ${technologies(offer.required)}`, `  deseables: ${technologies(offer.preferred)}`);
        }
    }
    return lines;
}

/** Por qué podrían entrar más de las que se cuentan: de las que la búsqueda descartó no hay descripción para comparar. */
export function lowMatchNote(count: number): string {
    if (count === 0) return "Las que la búsqueda descarta por match bajo no están acá: de esas no se guarda la descripción.";
    const [offers, those] = count === 1 ? ["1 oferta", "de esa"] : [`${count} ofertas`, "de esas"];
    return (
        `Aparte de las comparadas, hay ${offers} que la búsqueda descartó por match bajo (cuenta todas las que siguen anotadas, no solo las recientes). ` +
        `No se pueden comparar porque ${those} no se guarda la descripción: con el match nuevo podrían entrar más.`
    );
}
