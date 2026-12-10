import NextAuth from "next-auth";
import authConfig from "./auth.config";
import {
  decodePathname,
  hasRoleAccess,
  isPublicPath,
  isUnder,
  UNAUTHORIZED_REDIRECT,
} from "./routes.config";

const { auth } = NextAuth(authConfig);

export default auth((req) => {
  const { nextUrl } = req;
  // Se exige un usuario en la sesión, no solo que `req.auth` exista
  const isLoggedIn = !!req.auth?.user;
  const userRole = req.auth?.user?.role;
  const pathname = nextUrl.pathname;

  // 1. Check if the route is explicitly public
  // We can skip authentication for public routes like '/', '/login', '/api/auth'
  if (isPublicPath(pathname)) {
    return;
  }

  // Las APIs responden con un status en lugar de redirigir a una página HTML.
  // Se mira la ruta decodificada, que es la que Next termina sirviendo.
  const isApiRoute = isUnder(decodePathname(pathname), "/api");

  if (!isLoggedIn) {
    if (isApiRoute) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Not logged in -> redirect to login
    let callbackUrl = pathname;
    if (nextUrl.search) {
      callbackUrl += nextUrl.search;
    }
    const encodedCallbackUrl = encodeURIComponent(callbackUrl);
    return Response.redirect(
      new URL(`/login?callbackUrl=${encodedCallbackUrl}`, nextUrl)
    );
  }

  // Control por rol según los prefijos de protectedRoutes
  if (!hasRoleAccess(pathname, userRole)) {
    if (isApiRoute) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }
    return Response.redirect(new URL(UNAUTHORIZED_REDIRECT, nextUrl));
  }

  return;
});

// Invokes the proxy on all paths except for static files and next internals.
// El canal de recarga en caliente (solo existe en desarrollo) también queda afuera:
// sin sesión el proxy lo redirigía al login y la página no se actualizaba sola.
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|_next/hmr|_next/webpack-hmr|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
