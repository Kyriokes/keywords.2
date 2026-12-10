// Evitamos importar de @prisma/client para asegurar compatibilidad con Edge Runtime
export type UserRole = "ADMIN" | "HUNTER" | "RECRUITER" | "BUSINESS";

/**
 * Define las rutas públicas que no requieren autenticación.
 * Se comparan por igualdad exacta; `/api/auth` además incluye todas sus subrutas.
 */
export const publicRoutes = [
  "/",
  "/login",
  "/login/oauth-error",
  "/api/auth", // Rutas internas de NextAuth
  "/opengraph-image", // Imagen para compartir: la piden las redes, sin sesión
  // Los leen los buscadores y el navegador sin sesión; antes redirigían al login
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
  "/api/mcp", // Servidor MCP para agentes: se autentica con el token personal, no con la cookie
  "/api/cron/job-search", // Cron de Vercel: se autentica con CRON_SECRET
];

/** Coincide con la ruta exacta o con sus subrutas ("/user" no debe matchear "/users"). */
export const isUnder = (pathname: string, route: string) =>
  pathname === route || pathname.startsWith(`${route}/`);

/** true si la ruta se sirve sin sesión. */
export const isPublicPath = (pathname: string) =>
  publicRoutes.includes(pathname) || isUnder(pathname, "/api/auth");

/**
 * Diccionario de rutas protegidas y los roles que tienen acceso a ellas.
 * NOTA: El rol ADMIN tiene acceso a todo por defecto (se manejará en el proxy),
 * por lo que no es estrictamente necesario incluirlo en cada array, pero
 * puedes hacerlo para mayor claridad.
 */
export const protectedRoutes: Record<string, UserRole[]> = {
  "/admin": ["ADMIN"],
  "/api/admin": ["ADMIN"],
  "/api/debug": ["ADMIN"],
  "/user": ["HUNTER", "ADMIN"],
  "/recruiter": ["RECRUITER", "ADMIN"],
  "/business": ["BUSINESS", "ADMIN"],
};

/**
 * La ruta como la resuelve Next, con los %xx decodificados: sirve /admin para "/%61dmin".
 * Si no se puede decodificar se deja como vino.
 */
export const decodePathname = (pathname: string) => {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
};

/**
 * true si ese rol puede entrar a la ruta. ADMIN entra a todo; una ruta sin regla solo pide sesión.
 * Compara la ruta decodificada: escribirla con %xx no saltea la regla.
 */
export const hasRoleAccess = (pathname: string, role: UserRole | undefined) => {
  const decoded = decodePathname(pathname);
  const prefix = Object.keys(protectedRoutes).find((route) => isUnder(decoded, route));
  if (!prefix) return true;
  // Una sesión sin rol (token viejo o error de auth) tampoco pasa
  return role === "ADMIN" || (!!role && protectedRoutes[prefix].includes(role));
};

/**
 * Ruta por defecto a la que se redirige después de hacer login
 * si no se especifica otra.
 */
export const DEFAULT_LOGIN_REDIRECT = "/user/dashboard";

/**
 * Ruta para usuarios que intentan acceder a una vista sin los permisos necesarios.
 */
export const UNAUTHORIZED_REDIRECT = "/unauthorized";
