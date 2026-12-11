import "server-only";

import { auth } from "@/auth";
import prisma from "@/lib/prisma";
import { UserRole } from "@prisma/client";

/**
 * El id del usuario de la sesión solo si es ADMIN según la base de datos; si no, null.
 * No confía en el rol del JWT: un token emitido antes de un cambio de rol seguiría diciendo lo viejo.
 */
export async function adminSessionUserId(): Promise<string | null> {
    const session = await auth();
    if (!session?.user?.id) return null;

    const user = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { role: true },
    });
    return user?.role === UserRole.ADMIN ? session.user.id : null;
}

/** true solo si el usuario de la sesión es ADMIN según la base de datos (ver adminSessionUserId). */
export async function isAdminSession(): Promise<boolean> {
    return (await adminSessionUserId()) !== null;
}
