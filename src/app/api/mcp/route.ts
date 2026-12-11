import { authenticateAgent } from "@/lib/agent/auth";
import { failedAuthKey, isAuthThrottled, recordFailedAuth } from "@/lib/agent/authThrottle";
import { MAX_BATCH, handleMcpPayload } from "@/lib/agent/mcp";
import { parseBearerToken } from "@/lib/agent/tokens";
import { SERVER_INSTRUCTIONS, SERVER_VERSION, agentTools } from "@/lib/agent/tools";
import { isRateLimitedShared } from "@/lib/rateLimit";

// Servidor MCP para agentes como Claude Code. No usa la sesión con cookie: se autentica con
// el token personal que el usuario genera en KeyWords (ruta pública en el proxy).

// Una carta son hasta dos pedidos a la IA de 50 s cada uno (TOTAL_TIMEOUT_MS), y search_now consulta varios
// portales: el mismo máximo que la cola, que hace las dos cosas desde la app
export const maxDuration = 120;

const MAX_BODY_BYTES = 1_000_000;
const RATE_LIMIT = { max: 120, windowMs: 60_000 };

const SERVER_INFO = { name: "keywords", version: SERVER_VERSION, instructions: SERVER_INSTRUCTIONS };

const tooLarge = () => Response.json({ error: "Pedido demasiado grande." }, { status: 413 });
const tooMany = () => Response.json({ error: "Demasiados pedidos, esperá un minuto." }, { status: 429 });

/**
 * Lee el cuerpo como texto y corta apenas pasa de `maxBytes`; null si se pasó. No depende de Content-Length:
 * un cuerpo enviado en partes no lo trae, y leerlo entero para medirlo después ya ocupó la memoria.
 */
async function readBodyUpTo(request: Request, maxBytes: number): Promise<string | null> {
    if (!request.body) return "";
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
            // Se deja de leer: lo que falte no se recibe
            await reader.cancel().catch(() => undefined);
            return null;
        }
        chunks.push(value);
    }
    // TextDecoder y no Buffer.toString: descarta la marca de orden de bytes, igual que request.text()
    return new TextDecoder().decode(Buffer.concat(chunks));
}

const unauthorized = () =>
    Response.json(
        { error: "Token inválido, vencido o revocado. Generá uno en KeyWords > Conectar Claude Code." },
        { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="keywords"' } }
    );

export async function POST(request: Request) {
    // Sin un token con forma de token no hay nada que buscar en la base: 401 directo, sin contar ni frenar. Así un
    // cliente mal configurado no gasta el cupo de su IP y no deja afuera a los demás usuarios de esa red
    if (!parseBearerToken(request.headers.get("authorization"))) return unauthorized();

    // Los tokens bien formados que no valen se cuentan por IP: pasado el cupo se frenan acá, antes de buscarlos en
    // la base. Queda un caso: quien prueba tokens bien formados desde la misma IP frena también a los demás de ella
    const failedKey = failedAuthKey(request.headers);
    if (isAuthThrottled(failedKey)) return tooMany();

    const agent = await authenticateAgent(request);
    if (!agent) {
        recordFailedAuth(failedKey);
        return unauthorized();
    }

    // Por usuario y no por token: generar más tokens no multiplica el cupo. El contador vive en la base,
    // así que lo comparten todas las instancias. Se rechaza antes de leer el cuerpo.
    const rateKey = `mcp:${agent.userId}`;
    if (await isRateLimitedShared(rateKey, RATE_LIMIT.max, RATE_LIMIT.windowMs)) return tooMany();

    // Corte por el tamaño declarado antes de leer nada, y al leer por si no vino declarado o no era cierto
    if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return tooLarge();
    const body = await readBodyUpTo(request, MAX_BODY_BYTES);
    if (body === null) return tooLarge();

    let message: unknown;
    try {
        message = JSON.parse(body);
    } catch {
        return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
    }

    // Cada mensaje de un lote cuenta para el límite, no el lote entero como uno solo (el primero ya se contó)
    if (Array.isArray(message) && message.length > 1) {
        const extra = Math.min(message.length, MAX_BATCH + 1) - 1;
        // El límite compartido suma de a uno; se corta en el primero que no entra
        for (let i = 0; i < extra; i++) {
            if (await isRateLimitedShared(rateKey, RATE_LIMIT.max, RATE_LIMIT.windowMs)) return tooMany();
        }
    }

    const response = await handleMcpPayload(message, agent, agentTools, SERVER_INFO);
    return response ? Response.json(response) : new Response(null, { status: 202 });
}

// Sin sesiones ni notificaciones del servidor: no hay stream que abrir ni sesión que cerrar
export function GET() {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export function DELETE() {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
