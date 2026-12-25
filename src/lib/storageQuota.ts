import "server-only";
import type { Prisma } from "@prisma/client";

/**
 * Texto que puede guardar un perfil entre ofertas, respuestas, cartas, versiones de CV, notas del historial,
 * entrevistas y contactos.
 * Los topes de validation.ts cuentan filas, no bytes: sin este, una cuenta (o un agente con su token)
 * podía llenar varios GB de la base compartida. Un uso real queda muy por debajo: miles de ofertas
 * con su descripción y sus respuestas son unas decenas de MB.
 *
 * Los CV que carga el usuario quedan afuera a propósito: ya tienen su propio techo, fijo y chico
 * (LIMITS.cvsPerProfile CVs de hasta LIMITS.cvText caracteres, unos pocos MB), que no crece con el uso de la
 * cuenta. Contarlos acá solo haría que cargar un CV pudiera fallar por las ofertas guardadas.
 */
export const PROFILE_STORAGE_LIMIT_BYTES = 100 * 1024 * 1024;

export const STORAGE_FULL_MESSAGE =
    "Tu cuenta llegó al máximo de espacio. Borrá ofertas viejas o descartadas para poder guardar más.";

/** Bytes que ocupan los textos en la base (UTF-8). */
export function textBytes(...values: Array<string | null | undefined>): number {
    return values.reduce((total, value) => total + (value ? Buffer.byteLength(value, "utf8") : 0), 0);
}

/**
 * Bytes de texto que ya guarda el perfil: ofertas, respuestas, cartas, versiones de CV, notas del historial,
 * entrevistas y contactos (los CV cargados no, ver arriba). octet_length lee el largo sin descomprimir el valor.
 */
export async function profileStorageBytes(tx: Prisma.TransactionClient, profileId: string): Promise<number> {
    const rows = await tx.$queryRaw<{ bytes: bigint | number | string | null }[]>`
        SELECT
            COALESCE((SELECT SUM(octet_length("jobDescription") + COALESCE(octet_length("notes"), 0))
                      FROM "JobApplication" WHERE "profileId" = ${profileId}), 0)
          + COALESCE((SELECT SUM(octet_length(a."question") + octet_length(a."answer"))
                      FROM "ApplicationAnswer" a JOIN "JobApplication" j ON j."id" = a."applicationId"
                      WHERE j."profileId" = ${profileId}), 0)
          + COALESCE((SELECT SUM(octet_length(e."note"))
                      FROM "ApplicationEvent" e JOIN "JobApplication" j ON j."id" = e."applicationId"
                      WHERE j."profileId" = ${profileId}), 0)
          + COALESCE((SELECT SUM(octet_length("text")) FROM "CoverLetter" WHERE "profileId" = ${profileId}), 0)
          + COALESCE((SELECT SUM(octet_length("text")) FROM "CvVariant" WHERE "profileId" = ${profileId}), 0)
          + COALESCE((SELECT SUM(octet_length("timeZone") + COALESCE(octet_length("platform"), 0)
                                 + COALESCE(octet_length("meetingUrl"), 0) + COALESCE(octet_length("notes"), 0))
                      FROM "Interview" WHERE "profileId" = ${profileId}), 0)
          + COALESCE((SELECT SUM(octet_length("company") + octet_length("name") + COALESCE(octet_length("email"), 0))
                      FROM "Contact" WHERE "profileId" = ${profileId}), 0)
          AS bytes`;
    return Number(rows[0]?.bytes ?? 0);
}

/**
 * true si el perfil tiene lugar para `incoming` bytes más. Va dentro de withProfileLock, con su `tx`:
 * así dos escrituras simultáneas no leen el mismo uso y pasan las dos.
 */
export async function hasStorageFor(tx: Prisma.TransactionClient, profileId: string, incoming: number): Promise<boolean> {
    if (incoming <= 0) return true;
    return (await profileStorageBytes(tx, profileId)) + incoming <= PROFILE_STORAGE_LIMIT_BYTES;
}
