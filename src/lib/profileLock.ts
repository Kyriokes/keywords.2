import "server-only";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";

/** Cuánto espera, como máximo, a que haya una conexión libre para abrir la transacción. */
export const PROFILE_LOCK_MAX_WAIT_MS = 5_000;
/** Cuánto puede durar la transacción entera, contando la espera por el candado. */
export const PROFILE_LOCK_TIMEOUT_MS = 15_000;

/**
 * Corre `fn` dentro de una transacción con un candado exclusivo por perfil: dos llamadas para el mismo
 * perfil nunca se pisan, ni siquiera en instancias distintas. Sirve para "contar y después crear"
 * (cupos, topes): sin el candado dos pedidos simultáneos leen el mismo conteo y pasan los dos.
 *
 * El candado es de transacción (pg_advisory_xact_lock): se suelta solo al terminar, con commit o rollback,
 * y funciona con el pooler en modo transacción. Todo lo que tenga que quedar protegido hay que hacerlo
 * con el `tx` que recibe `fn`, no con el cliente global. Si `fn` tira un error, la transacción se deshace.
 */
export function withProfileLock<T>(profileId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return prisma.$transaction(
        async (tx) => {
            // $executeRaw y no $queryRaw: la función devuelve void y Prisma no sabe leer esa columna
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${profileId}))`;
            return fn(tx);
        },
        { maxWait: PROFILE_LOCK_MAX_WAIT_MS, timeout: PROFILE_LOCK_TIMEOUT_MS },
    );
}
