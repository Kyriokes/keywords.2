// Solo lectura: no escribe nada en la base (todo va en una transacción READ ONLY). Compara el match de siempre con el
// que mira primero lo que el aviso exige, sobre las últimas 300 ofertas guardadas, para decidir si encenderlo.
// Uso: PROFILE_ID=... npx tsx --env-file=.env scripts/compare-match.ts
// PROFILE_ID es obligatorio: son las ofertas de una persona y el script no elige un perfil por vos.
// Muestra empresa, puesto y los dos números; nunca descripciones ni datos del CV.
import { PrismaClient } from "@prisma/client";
import { offerSections, scoreOffer } from "../src/lib/applications/match";
import { compareMatches, type ComparedOffer } from "../src/lib/applications/matchComparison";
import { DEFAULT_WORK_MODES, SENIORITY_POLICIES, checkEligibility, type EligibilityRules } from "../src/lib/ingest/eligibility";
import { toKeywordCategory } from "../src/lib/keywords/categories";
import { matchText, type AliasIndex } from "../src/lib/keywords/core";
import { SENIORITY_LEVELS } from "../src/lib/positions/rules";

const MAX_OFFERS = 300;
const TIMEOUT_MS = 60_000;

/** Un problema que se explica solo: se muestra sin el detalle técnico. */
class UsageError extends Error {}

/** Todo lo que hace falta de la base, en una sola lectura. */
function readProfile(prisma: PrismaClient, profileId: string) {
    return prisma.$transaction(
        async (tx) => {
            await tx.$executeRaw`SET TRANSACTION READ ONLY`;
            return {
                cv: await tx.cV.findFirst({ where: { profileId, isPrimary: true }, select: { keywords: { select: { keywordId: true } } } }),
                settings: await tx.jobSearchSettings.findUnique({
                    where: { profileId },
                    select: { minScore: true, autoApproveMinScore: true, seniorityPolicy: true },
                }),
                offers: await tx.jobApplication.findMany({
                    where: { profileId },
                    orderBy: { createdAt: "desc" },
                    take: MAX_OFFERS,
                    select: { company: true, jobTitle: true, jobDescription: true, source: true, seniority: true },
                }),
                // De estas quedan el motivo y el número, no la descripción: no se les puede calcular el match nuevo
                lowMatch: await tx.ingestedOffer.count({ where: { profileId, decision: "REJECTED", reason: { startsWith: "Match " } } }),
                aliases: await tx.keywordAlias.findMany({
                    where: { keyword: { isApproved: true, isBlocked: false } },
                    select: { aliasText: true, exactText: true, keyword: { select: { id: true, canonicalText: true, category: true } } },
                }),
            };
        },
        { timeout: TIMEOUT_MS }
    );
}

async function main(prisma: PrismaClient, profileId: string) {
    const { cv, settings, offers, lowMatch, aliases } = await readProfile(prisma, profileId);
    if (!cv) throw new UsageError("Ese perfil no existe o no tiene un CV principal: sin CV no hay match que comparar.");
    if (offers.length === 0) throw new UsageError("Ese perfil no tiene ofertas guardadas.");

    // El mismo diccionario que usa la app: solo las keywords aprobadas
    const index: AliasIndex = new Map(aliases.map((alias) => [alias.aliasText, { keywordId: alias.keyword.id, exactText: alias.exactText }]));
    const keywords = new Map(
        aliases.map(({ keyword }) => [keyword.id, { id: keyword.id, name: keyword.canonicalText, category: toKeywordCategory(keyword.category) }])
    );
    const detect = async (text: string) => Array.from(matchText(text, index).keys(), (id) => keywords.get(id)!);

    const cvKeywordIds = cv.keywords.map((keyword) => keyword.keywordId);
    const minScore = settings?.minScore ?? 40;
    const rules: EligibilityRules = {
        workModes: DEFAULT_WORK_MODES,
        seniorityPolicy: SENIORITY_POLICIES.find((policy) => policy === settings?.seniorityPolicy) ?? "FLEXIBLE",
        minScore,
        minRelocationSalaryUsd: null,
    };
    const compared: ComparedOffer[] = [];
    for (const { company, jobTitle: title, jobDescription: description, source, seniority } of offers) {
        const all = await detect(description);
        const sections = await offerSections(description, all, detect);
        compared.push({
            company,
            title,
            // A las Senior se les pide más: el mínimo sale de la misma regla que usa la búsqueda
            minScore: checkEligibility({ source: source ?? "", title, location: null, description, seniority: SENIORITY_LEVELS.find((level) => level === seniority) ?? null }, rules).minScore,
            ...scoreOffer({ all, ...sections, cvKeywordIds }, true),
        });
    }

    console.log(`Comparación del match sobre tus últimas ${offers.length} ofertas guardadas (mínimo para la cola: ${minScore}%).`);
    console.log("Los dos números se calcularon ahora, con tu CV principal: pueden no ser los que quedaron guardados.\n");
    console.log(compareMatches(compared, settings?.autoApproveMinScore ?? null).join("\n"));
    console.log(
        lowMatch > 0
            ? `\nNo están las ${lowMatch} que la búsqueda descartó por match bajo: de esas no se guarda la descripción. Con el match nuevo, algunas podrían entrar.`
            : "\nLas que la búsqueda descarta por match bajo no están acá: de esas no se guarda la descripción."
    );
    console.log("\nNo se cambió nada. Para encenderlo: MATCH_BY_REQUIREMENTS=1 en las variables de entorno (en Vercel, Settings → Environment");
    console.log("Variables) y volver a desplegar. Vale para las ofertas nuevas de todos los usuarios; lo guardado queda como está.");
}

async function run() {
    const profileId = process.env.PROFILE_ID?.trim();
    if (!profileId) throw new UsageError("Falta PROFILE_ID: PROFILE_ID=... npx tsx --env-file=.env scripts/compare-match.ts");
    if (!process.env.DATABASE_URL) throw new UsageError("Falta DATABASE_URL: pasala por entorno o con --env-file=.env.");
    const prisma = new PrismaClient();
    try {
        await main(prisma, profileId);
    } finally {
        await prisma.$disconnect();
    }
}

run().catch((error) => {
    console.error(error instanceof UsageError ? error.message : error);
    process.exitCode = 1;
});
