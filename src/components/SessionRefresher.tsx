"use client";

import { useEffect } from "react";
import { ROLE_REFRESH_INTERVAL_MS } from "@/lib/auth/tokenRefresh";

// Fuera del componente: si React lo vuelve a montar no se repite el pedido
let lastRefresh = 0;

/**
 * Mantiene al día la cookie de sesión. El servidor relee el rol de la base, pero desde una página
 * no puede guardar el token renovado: solo la respuesta de /api/auth/session escribe la cookie,
 * que es lo único que ve el proxy. Sin este pedido, el proxy seguiría con el rol del día del login
 * y la cookie de un usuario borrado no se limpiaría nunca.
 */
export function SessionRefresher() {
    useEffect(() => {
        const refresh = () => {
            if (document.visibilityState !== "visible") return;
            if (Date.now() - lastRefresh < ROLE_REFRESH_INTERVAL_MS) return;
            lastRefresh = Date.now();
            // Si falla no pasa nada: se reintenta en la próxima vuelta
            fetch("/api/auth/session", { cache: "no-store" }).catch(() => {});
        };

        refresh();
        const timer = window.setInterval(refresh, ROLE_REFRESH_INTERVAL_MS);
        // Una pestaña que estuvo horas en segundo plano se pone al día apenas vuelve
        document.addEventListener("visibilitychange", refresh);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, []);

    return null;
}
