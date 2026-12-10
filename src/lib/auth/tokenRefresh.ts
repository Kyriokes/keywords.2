import type { JWT } from "next-auth/jwt";

/** Cada cuánto se vuelve a leer de la base el rol del usuario de una sesión. */
export const ROLE_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

type UserRole = JWT["role"];
type RoleLookup = (userId: string) => Promise<{ role: UserRole } | null>;

/**
 * Pone al día una sesión ya emitida: relee el rol si pasó el intervalo y devuelve null si el
 * usuario ya no existe (Auth.js entonces borra la cookie). Sin esto el token se renovaba solo
 * con el rol del día del login, y borrar a un usuario no le cerraba la sesión.
 */
export async function refreshTokenRole(
    token: JWT,
    loadUser: RoleLookup,
    now: number = Date.now(),
    onError: (error: unknown) => void = () => {}
): Promise<JWT | null> {
    const userId = typeof token.id === "string" && token.id ? token.id : token.sub;
    if (!userId) return null;

    const age = typeof token.roleCheckedAt === "number" ? now - token.roleCheckedAt : Infinity;
    if (age >= 0 && age < ROLE_REFRESH_INTERVAL_MS) return token;

    let user: { role: UserRole } | null;
    try {
        user = await loadUser(userId);
    } catch (error) {
        // Una caída de la base no tiene que cerrarle la sesión a nadie: se reintenta en el próximo pedido
        onError(error);
        return token;
    }
    if (!user) return null;

    return { ...token, role: user.role, roleCheckedAt: now };
}

/** true si la cookie es la de sesión de Auth.js (con o sin prefijo seguro, entera o partida). */
export const isSessionCookieName = (name: string) => /^(__Secure-)?authjs\.session-token(\.\d+)?$/.test(name);
