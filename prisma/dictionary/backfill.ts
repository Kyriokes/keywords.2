// Estandariza los datos guardados antes del diccionario. Correr después de `pnpm dictionary:seed --apply`
// (en una base no local, también --target=<host>/<base>).
//
//   pnpm dictionary:backfill           simulación: informa qué haría, no escribe
//   pnpm dictionary:backfill --apply   aplica los cambios
//
// En una base que no es local, --apply exige además --target=<host>/<base>, tal como lo muestra
// la línea "Base:" (ver target.ts).
//
// Pasos:
//   1. CVs con texto: sus keywords se recalculan con el diccionario (dejan de ser una bolsa de palabras).
//   2. Keywords sin verificar que quedaron sin ningún vínculo: se borran (las bloqueadas no).
//   3. Keywords de postulaciones sin alias: se fusionan con la entrada que tiene su clave,
//      o se les crea el alias para que las próximas variantes caigan en la misma.
//   4. Postulaciones sin rol: se clasifica su título con el diccionario de roles.
import { PrismaClient } from "@prisma/client";
import { matchText, type AliasIndex } from "../../src/lib/keywords/core";
import { mergeKeywordInto } from "../../src/lib/keywords/merge";
import { buildRoleDictionary, classifyTitle } from "../../src/lib/positions/classify";
import { orphanKeywordWhere, planKeywordBackfill } from "./backfill-plan";
import { describeTarget, resolveRun } from "./target";

const run = resolveRun(process.argv.slice(2));
const apply = run.apply;
const prisma = new PrismaClient();

const nameOf = (keyword: { displayName: string | null; canonicalText: string }) =>
    keyword.displayName || keyword.canonicalText;

async function main() {
    // Se pidió escribir en una base que no es local sin nombrarla: se corta antes de conectarse
    if (run.error) {
        console.error(`Base: ${describeTarget()}\n${run.error}`);
        process.exitCode = 1;
        return;
    }
    console.log(`Base: ${describeTarget()} | ${apply ? "APLICANDO CAMBIOS" : "SIMULACIÓN (no escribe; usar --apply para aplicar)"}`);

    // ── 1. Keywords de los CVs ──────────────────────────────────────────────
    const dictionaryAliases = await prisma.keywordAlias.findMany({
        where: { keyword: { isApproved: true, isBlocked: false } },
        select: { aliasText: true, exactText: true, keywordId: true },
    });
    if (dictionaryAliases.length === 0) {
        console.error("El diccionario está vacío. Corré primero: pnpm dictionary:seed --apply (en una base no local, también --target=<host>/<base>)");
        process.exitCode = 1;
        return;
    }
    const index: AliasIndex = new Map(
        dictionaryAliases.map((alias) => [alias.aliasText, { keywordId: alias.keywordId, exactText: alias.exactText }])
    );

    const cvs = await prisma.cV.findMany({
        select: { id: true, text: true, _count: { select: { keywords: true } } },
    });
    const withText = cvs.filter((cv) => cv.text.trim());

    let linksBefore = 0;
    let linksAfter = 0;
    for (const cv of withText) {
        const keywordIds = Array.from(matchText(cv.text, index).keys());
        linksBefore += cv._count.keywords;
        linksAfter += keywordIds.length;

        if (apply) {
            await prisma.$transaction([
                prisma.cVKeyword.deleteMany({ where: { cvId: cv.id } }),
                prisma.cVKeyword.createMany({
                    data: keywordIds.map((keywordId) => ({ cvId: cv.id, keywordId })),
                    skipDuplicates: true,
                }),
            ]);
        }
    }
    console.log(`1. CVs: ${withText.length} con texto (de ${cvs.length}). ` +
        `Sus vínculos con keywords pasan de ${linksBefore} a ${linksAfter}.`);

    // ── 2. Keywords huérfanas ───────────────────────────────────────────────
    // Las bloqueadas y las recién creadas no entran (ver orphanKeywordWhere)
    const orphans = orphanKeywordWhere(new Date());
    if (apply) {
        const { count } = await prisma.keyword.deleteMany({ where: orphans });
        console.log(`2. Huérfanas: se borraron ${count} keywords sin verificar que ya no usaba nadie.`);
    } else {
        // En simulación los CVs no se recalcularon: cuentan las que hoy solo usan CVs con texto
        const estimate = await prisma.keyword.count({
            where: { ...orphans, cvs: { every: { cvId: { in: withText.map((cv) => cv.id) } } } },
        });
        console.log(`2. Huérfanas: se borrarían ${estimate} keywords sin verificar que no pide ninguna postulación.`);
    }

    // ── 3. Keywords de postulaciones sin alias ──────────────────────────────
    const keywords = await prisma.keyword.findMany({
        // Las que solo usa algún CV sin texto no se tocan
        where: { OR: [{ isApproved: true }, { aliases: { some: {} } }, { jobApplications: { some: {} } }] },
        select: {
            id: true,
            displayName: true,
            canonicalText: true,
            isApproved: true,
            isBlocked: true,
            aliases: { select: { aliasText: true } },
        },
    });
    const approvedIds = new Set(keywords.filter((keyword) => keyword.isApproved).map((keyword) => keyword.id));

    const steps = planKeywordBackfill(keywords.map((keyword) => ({
        id: keyword.id,
        name: nameOf(keyword),
        isApproved: keyword.isApproved,
        isBlocked: keyword.isBlocked,
        aliasKeys: keyword.aliases.map((alias) => alias.aliasText),
    })));
    const aliasSteps = steps.flatMap((step) => (step.type === "alias" ? [step] : []));
    const mergeSteps = steps.flatMap((step) => (step.type === "merge" ? [step] : []));
    const intoDictionary = mergeSteps.filter((step) => approvedIds.has(step.targetId)).length;

    console.log(`3. Keywords de postulaciones: ${intoDictionary} variantes se fusionan con una entrada del diccionario, ` +
        `${mergeSteps.length - intoDictionary} con otra variante sin verificar y ${aliasSteps.length} reciben su alias.`);

    if (apply) {
        await prisma.keywordAlias.createMany({
            data: aliasSteps.map((step) => ({ aliasText: step.aliasText, keywordId: step.keywordId })),
            skipDuplicates: true,
        });
        for (const step of mergeSteps) {
            await prisma.$transaction((tx) => mergeKeywordInto(tx, step.sourceId, step.targetId));
        }
    }

    // ── 4. Roles de las postulaciones ───────────────────────────────────────
    const roles = await prisma.canonicalPosition.findMany({
        where: { isActive: true },
        select: { id: true, name: true, aliases: { select: { aliasText: true } } },
    });
    if (roles.length === 0) {
        console.log("4. Roles: no hay roles cargados; corré primero pnpm dictionary:seed --apply (en una base no local, también --target=<host>/<base>).");
    } else {
        const roleDictionary = buildRoleDictionary(roles.map((role) => ({
            id: role.id,
            name: role.name,
            aliasKeys: role.aliases.map((alias) => alias.aliasText),
        })));

        const applications = await prisma.jobApplication.findMany({
            select: { id: true, jobTitle: true, canonicalPositionId: true },
        });

        // Solo se completan las que no tienen rol: lo que ya asignó un admin no se toca
        const idsByTarget = new Map<string, { roleId: string; seniority: string | null; ids: string[] }>();
        const unclassified = new Map<string, number>();
        let alreadyClassified = 0;
        let newlyClassified = 0;

        for (const application of applications) {
            if (application.canonicalPositionId) {
                alreadyClassified++;
                continue;
            }
            const { roleId, seniority, core } = classifyTitle(application.jobTitle, roleDictionary);
            if (!roleId) {
                const key = core || application.jobTitle;
                unclassified.set(key, (unclassified.get(key) ?? 0) + 1);
                continue;
            }
            newlyClassified++;
            const target = idsByTarget.get(`${roleId}|${seniority}`) ?? { roleId, seniority, ids: [] };
            target.ids.push(application.id);
            idsByTarget.set(`${roleId}|${seniority}`, target);
        }

        const classified = alreadyClassified + newlyClassified;
        const share = applications.length > 0 ? Math.round((classified / applications.length) * 100) : 0;
        console.log(`4. Roles: ${classified} de ${applications.length} postulaciones quedan con rol (${share}%); ` +
            `${newlyClassified} se clasifican ahora y ${alreadyClassified} ya lo tenían.`);

        if (unclassified.size > 0) {
            console.log(`   Títulos sin rol (${unclassified.size} distintos), para asignar en /admin → Puestos:`);
            const top = Array.from(unclassified).sort((a, b) => b[1] - a[1]).slice(0, 30);
            for (const [core, count] of top) {
                console.log(`  ${String(count).padStart(4)}  ${core}`);
            }
        }

        if (apply) {
            for (const { roleId, seniority, ids } of idsByTarget.values()) {
                await prisma.jobApplication.updateMany({
                    where: { id: { in: ids }, canonicalPositionId: null },
                    // Si el título no dice el nivel se deja el que ya estaba guardado
                    data: seniority ? { canonicalPositionId: roleId, seniority } : { canonicalPositionId: roleId },
                });
            }
        }
    }

    // ── Candidatas a sumar al diccionario ───────────────────────────────────
    const pending = await prisma.keyword.findMany({
        where: { isApproved: false, isBlocked: false, jobApplications: { some: {} } },
        select: { displayName: true, canonicalText: true, _count: { select: { jobApplications: true } } },
        orderBy: { jobApplications: { _count: "desc" } },
        take: 50,
    });
    console.log(`\nSin verificar más pedidas${apply ? "" : " (antes de fusionar)"}: candidatas a aprobar en /admin o sumar a tech.json`);
    for (const keyword of pending) {
        console.log(`  ${String(keyword._count.jobApplications).padStart(4)}  ${nameOf(keyword)}`);
    }

    console.log(apply ? "\nListo." : "\nSimulación terminada: no se escribió nada.");
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
