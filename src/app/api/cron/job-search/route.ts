import { timingSafeEqual } from "node:crypto";
import { runDueSearches } from "@/lib/ingest/batch";

// Búsqueda automática de ofertas para todos los que la activaron. La llama el cron de Vercel (vercel.json) con
// `Authorization: Bearer $CRON_SECRET`; es ruta pública en el proxy. Hoy corre una vez por día. Cada corrida busca
// solo para los perfiles a los que les toca (ver runDueSearches): si un día hacen falta más corridas, se suman
// entradas en vercel.json con una hora o dos de diferencia y las que siguen a la primera toman a los que quedaron
// afuera. Repetir una corrida no le busca dos veces a nadie. Al final, en el tiempo que queda, se cierran las ofertas
// de esos perfiles que ya no están publicadas.

export const maxDuration = 300;

function isAuthorized(request: Request): boolean {
    const secret = process.env.CRON_SECRET;
    if (!secret) return false;
    const expected = Buffer.from(`Bearer ${secret}`);
    const received = Buffer.from(request.headers.get("authorization") ?? "");
    return received.length === expected.length && timingSafeEqual(received, expected);
}

export async function GET(request: Request) {
    if (!isAuthorized(request)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    return Response.json(await runDueSearches());
}
