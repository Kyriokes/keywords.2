import "server-only";

import { linkKey } from "@/lib/applications/linkKey";
import prisma from "@/lib/prisma";
import { REMEMBERED_DECISIONS } from "./stats";

/** Postulaciones por consulta: al vaciar el historial pueden ser miles, y cada una suma dos valores al filtro. */
const BATCH_SIZE = 500;

/** Lo que identifica a una postulación para la búsqueda: su id en la fuente y el link de la publicación. */
type DeletedApplication = { externalId: string | null; link: string | null };

const unique = (values: (string | null)[]) => Array.from(new Set(values.filter((value): value is string => !!value)));

/**
 * Se llama antes de borrar postulaciones (sin lista: todas las del perfil). Lo que la búsqueda ya había anotado de
 * esas ofertas queda como "ya estaba en tu cuenta", que es la decisión que la búsqueda respeta para no volver a
 * traer una oferta (REMEMBERED_DECISIONS). Las reconoce por id de la fuente, por link exacto y, como la creación, por
 * la clave del link (otra escritura del mismo link: barra final, parámetros de seguimiento, http, www).
 *
 * Cubre la oferta que la búsqueda había visto y descartado o dejado para después, que el usuario (o el agente)
 * cargó aparte y borró antes de la búsqueda siguiente: sin esto volvía a la cola en cuanto pasara los filtros.
 * No crea filas: una oferta que ninguna búsqueda vio no tiene fuente ni id que anotar, y esa sigue sin recordarse.
 *
 * Nunca tira: es memoria para la búsqueda, no puede impedir el borrado que pidió el usuario.
 */
export async function rememberDeletedApplications(profileId: string, applications?: DeletedApplication[]): Promise<void> {
    try {
        const deleted =
            applications ?? (await prisma.jobApplication.findMany({ where: { profileId }, select: { externalId: true, link: true } }));
        const known = deleted.filter((application) => application.externalId || application.link);
        for (let start = 0; start < known.length; start += BATCH_SIZE) {
            const batch = known.slice(start, start + BATCH_SIZE);
            await prisma.ingestedOffer.updateMany({
                where: {
                    profileId,
                    decision: { notIn: [...REMEMBERED_DECISIONS] },
                    OR: [
                        { externalId: { in: unique(batch.map((application) => application.externalId)) } },
                        { url: { in: unique(batch.map((application) => application.link)) } },
                    ],
                },
                data: { decision: "IN_ACCOUNT", reason: null },
            });
        }

        // Lo que no coincidió exacto se busca por la clave del link entre las que todavía no se recuerdan. Son las
        // filas del perfil que dejó la retención de la búsqueda: se leen una vez, solo el id y el link.
        const keys = new Set(unique(known.map((application) => application.link)).map(linkKey));
        if (keys.size === 0) return;
        const candidates = await prisma.ingestedOffer.findMany({
            where: { profileId, decision: { notIn: [...REMEMBERED_DECISIONS] } },
            select: { id: true, url: true },
        });
        const matching = candidates.filter((offer) => keys.has(linkKey(offer.url))).map((offer) => offer.id);
        for (let start = 0; start < matching.length; start += BATCH_SIZE) {
            await prisma.ingestedOffer.updateMany({
                where: { profileId, id: { in: matching.slice(start, start + BATCH_SIZE) } },
                data: { decision: "IN_ACCOUNT", reason: null },
            });
        }
    } catch (error) {
        console.error(`Deleted applications not remembered for ${profileId}:`, error);
    }
}
