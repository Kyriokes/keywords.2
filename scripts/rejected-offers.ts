// Solo lectura: no escribe nada en la base. Lista las ofertas que los filtros rechazaron en la última búsqueda,
// con el motivo actual, para ver cuáles quedarían si se aflojara una regla.
// Uso: PROFILE_ID=... npx tsx --env-file=.env scripts/rejected-offers.ts
// PROFILE_ID es obligatorio: el informe tiene las ofertas de una persona y el script no elige un perfil por vos.
// Opcional: OUT=ruta/del/informe.md (por defecto va a la carpeta temporal del sistema, fuera del repositorio);
// LIMIT=60 para cuántas mostrar por motivo "blando".
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const LIMIT = Number(process.env.LIMIT ?? 60);
const HARD_LIMIT = 12;
const OUT = resolve(process.env.OUT?.trim() || join(tmpdir(), "keywords", "rechazadas_ultima_busqueda.md"));

// Motivos que difícilmente se arreglan aflojando una regla: se muestran pocos ejemplos
const HARD = /otro pa[ií]s|liderazgo|Aviso en otro idioma|ciudadan|permiso de trabajo|Exige vivir|Pide (alem|franc|portug|ár|chin|pol|ital|japon|corean|ruso)|entrenar IA|No es una vacante|Sin sueldo|Evitás|mudanza|Presencial|Solo para|Only|Restringid/i;

const category = (reason: string) =>
    reason
        .replace(/\(.*?\)/g, "")
        .replace(/\d+([.,]\d+)?/g, "N")
        .replace(/\s+/g, " ")
        .trim();

async function main() {
    // Antes, sin PROFILE_ID, tomaba el perfil con la búsqueda más reciente: podía ser el de cualquier usuario
    const profileId = process.env.PROFILE_ID?.trim();
    if (!profileId) {
        throw new Error("Falta PROFILE_ID: indicá de qué perfil querés el informe (PROFILE_ID=... npx tsx --env-file=.env scripts/rejected-offers.ts).");
    }
    // Las carpetas de notas del editor no son lugar para datos de un perfil; se comprueba antes de consultar la base
    if (OUT.split(sep).some((part) => part.toLowerCase() === ".trae")) {
        throw new Error("OUT no puede estar dentro de una carpeta .trae/. Elegí otra ruta o dejá la carpeta temporal por defecto.");
    }

    const latest = await prisma.ingestedOffer.findFirst({ where: { profileId }, orderBy: { lastSeenAt: "desc" }, select: { lastSeenAt: true } });
    if (!latest) throw new Error("No hay ofertas registradas para ese perfil.");
    const since = new Date(latest.lastSeenAt.getTime() - 10 * 60 * 1000);

    const offers = await prisma.ingestedOffer.findMany({
        where: { profileId, decision: "REJECTED", lastSeenAt: { gte: since } },
        orderBy: [{ score: "desc" }, { title: "asc" }],
    });

    const parts = (reason: string | null) => (reason ?? "(sin motivo)").split(" · ");
    const single = offers.filter((offer) => parts(offer.reason).length === 1);
    const multi = offers.length - single.length;

    const groups = new Map<string, typeof offers>();
    for (const offer of single) {
        const key = category(offer.reason ?? "(sin motivo)");
        groups.set(key, [...(groups.get(key) ?? []), offer]);
    }
    // Los blandos primero (de menos a más ofertas: las pocas son las más fáciles de revisar)
    const ordered = [...groups.entries()].sort(([a, listA], [b, listB]) => {
        const hardA = HARD.test(a) ? 1 : 0;
        const hardB = HARD.test(b) ? 1 : 0;
        return hardA - hardB || listA.length - listB.length;
    });

    const lines: string[] = [];
    lines.push(`# Ofertas rechazadas en la última búsqueda`);
    lines.push("");
    lines.push(`Búsqueda de ${latest.lastSeenAt.toISOString()} · perfil ${profileId}`);
    lines.push("");
    lines.push(`- Rechazadas por los filtros: **${offers.length}**`);
    lines.push(`- Con un solo motivo: **${single.length}** (si se afloja esa regla, entran a revisión)`);
    lines.push(`- Con 2 o más motivos: **${multi}** (aflojar una regla no alcanza)`);
    lines.push("");
    lines.push(`## Motivos únicos`);
    lines.push("");
    lines.push(`| Motivo | Ofertas | Tipo |`);
    lines.push(`|---|---|---|`);
    for (const [key, list] of ordered) lines.push(`| ${key} | ${list.length} | ${HARD.test(key) ? "difícil de aflojar" : "se puede aflojar"} |`);

    for (const [key, list] of ordered) {
        const hard = HARD.test(key);
        const shown = list.slice(0, hard ? HARD_LIMIT : LIMIT);
        lines.push("");
        lines.push(`## ${key} (${list.length})`);
        lines.push("");
        for (const offer of shown) {
            const where = [offer.company, offer.location, offer.seniority].filter(Boolean).join(" · ");
            const score = offer.score != null ? ` · match ${offer.score}%` : "";
            lines.push(`- [${offer.title}](${offer.url}) — ${where}${score} · ${offer.reason ?? ""} · ${offer.source}${offer.board ? `:${offer.board}` : ""}`);
        }
        if (list.length > shown.length) lines.push(`- … y ${list.length - shown.length} más`);
    }

    // La carpeta se crea si falta; el informe queda legible solo para quien corre el script
    mkdirSync(dirname(OUT), { recursive: true, mode: 0o700 });
    writeFileSync(OUT, `${lines.join("\n")}\n`, { encoding: "utf8", mode: 0o600 });
    console.log(`Rechazadas: ${offers.length} (un motivo: ${single.length}, varios: ${multi}).`);
    console.log(`Informe: ${OUT}`);
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
