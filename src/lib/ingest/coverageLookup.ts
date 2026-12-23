import "server-only";

import { linkKey } from "@/lib/applications/linkKey";
import prisma from "@/lib/prisma";
import { normalizeLink } from "@/lib/validation";
import { coverageUrl, explainMiss, externalIdsFromUrl, urlNeedles, type Coverage } from "./coverage";
import { loadSearchSettings } from "./settings";
import { isRememberedOffer } from "./stats";

/** Filas que se miran como mucho por link: con todos los pedazos en el filtro, casi siempre es una. */
const CANDIDATES = 50;

const SEEN_SELECT = { decision: true, reason: true, url: true } as const;

/** Lo que la búsqueda anotó de la oferta de este link: por externalId si el link lo dice y si no por linkKey. */
async function findSeen(profileId: string, url: string) {
    const ids = externalIdsFromUrl(url);
    if (ids.length) {
        const rows = await prisma.ingestedOffer.findMany({
            where: { profileId, externalId: { in: ids } },
            select: SEEN_SELECT,
            take: ids.length,
        });
        if (rows.length) return rows;
    }
    // IngestedOffer no guarda la clave del link: se acota con pedazos que tienen que estar y se compara acá
    const needles = urlNeedles(url);
    if (!needles.length) return [];
    const rows = await prisma.ingestedOffer.findMany({
        where: { profileId, AND: needles.map((needle) => ({ url: { contains: needle } })) },
        orderBy: { lastSeenAt: "desc" },
        select: SEEN_SELECT,
        take: CANDIDATES,
    });
    const key = linkKey(url);
    return rows.filter((row) => linkKey(row.url) === key);
}

/**
 * Por qué la búsqueda no había traído esta oferta (ver ./coverage.ts). Se llama con la oferta ya guardada y nunca
 * tira: es una explicación, no puede hacer fallar la carga.
 */
export async function findCoverage(
    profileId: string,
    offer: { link?: string | null; applyUrl?: string | null }
): Promise<Coverage | null> {
    try {
        const url = coverageUrl(offer.link, offer.applyUrl);
        if (!url) return null;
        const links = [offer.link, offer.applyUrl].map((link) => (link ? normalizeLink(link) : null));
        const [{ atsBoards, sources }, ...found] = await Promise.all([
            loadSearchSettings(profileId),
            ...Array.from(new Set(links.filter((link): link is string => !!link))).map((link) => findSeen(profileId, link)),
        ]);
        const rows = found.flat();
        // Si alguna dice que ya entró a la cola o a la cuenta, eso es lo que pasó
        const seen = rows.find(isRememberedOffer) ?? rows[0] ?? null;
        return explainMiss({ url, following: atsBoards, sources, seen });
    } catch (error) {
        console.error(`Coverage not computed for ${profileId}:`, error);
        return null;
    }
}
