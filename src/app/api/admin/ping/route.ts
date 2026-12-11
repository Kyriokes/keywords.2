import { NextRequest, NextResponse } from "next/server";
import { createProvider } from "@/lib/ia/providers/factory";
import { providerManager } from "@/lib/ia/providerManager";
import { adminSessionUserId } from "@/lib/auth-guards";
import { isRateLimitedShared } from "@/lib/rateLimit";

// Pings por administrador y por minuto: alcanza para probar todos los proveedores un par de veces
const PINGS_PER_MINUTE = 20;

// Solo POST: el ping llama de verdad al proveedor y le cambia la pausa. La cookie de sesión viaja en las
// navegaciones GET que arrancan en otro sitio, pero no en un POST: así un link ajeno no puede dispararlo.
export async function POST(req: NextRequest) {
    try {
        // Cada ping es una llamada real (y facturable) al proveedor: solo para administradores
        const adminId = await adminSessionUserId();
        if (!adminId) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const searchParams = req.nextUrl.searchParams;
        const providerId = searchParams.get("provider");

        if (!providerId) {
            return NextResponse.json({ error: "Provider ID is required" }, { status: 400 });
        }

        const provider = createProvider(providerId);
        if (!provider) {
            return NextResponse.json({ error: "Provider not found or not configured" }, { status: 404 });
        }

        if (await isRateLimitedShared(`admin-ping:${adminId}`, PINGS_PER_MINUTE, 60_000)) {
            return NextResponse.json({ status: "error", error: "Demasiados pings seguidos. Esperá un minuto." }, { status: 429 });
        }

        const start = Date.now();
        const healthResult = await provider.checkHealth();
        const latency = Date.now() - start;

        // Así el estado del panel (y el router) reflejan lo que acaba de pasar
        providerManager.reportPing(provider.id, healthResult);

        if (healthResult.ok) {
            return NextResponse.json({ status: "ok", latency });
        } else {
            // `error` ya viene clasificado por el proveedor (describeProviderError): no es el texto crudo del SDK
            return NextResponse.json({ status: "error", latency, error: healthResult.error }, { status: 503 });
        }
    } catch (error: unknown) {
        console.error("Error in ping route:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
