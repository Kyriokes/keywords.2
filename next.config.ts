import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

// Solo se cargan recursos propios: scripts, estilos, fuentes, marcos y conexiones de otros orígenes
// quedan bloqueados. Los scripts en línea siguen permitidos ('unsafe-inline') porque Next los usa
// para hidratar la página y quitarlos exige un nonce por pedido generado en el proxy.
// - 'unsafe-eval' y los websockets solo en desarrollo: los necesitan React y la recarga en caliente.
// - Sin form-action: el botón de ingreso es un formulario que termina en una redirección al
//   proveedor, y esa directiva también se aplica a las redirecciones.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Los navegadores lo ignoran sobre http, así que no afecta el desarrollo local
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
];

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdf2json"],
  turbopack: {},
  devIndicators: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
