// Arma src/data/employers.json, el directorio de empresas para seguir, a partir de tres repos abiertos clonados
// aparte: career-ops (employers/boards, CC BY 4.0), ats-scrapers (ats-companies, MIT) y portales-empleo (los links de
// HiringRoom de su README, MIT). Solo lee sus datos; no ejecuta nada de ellos. Los avisos de licencia están en
// THIRD_PARTY_NOTICES.md.
// Uso: npx tsx scripts/import-employers.ts <ruta-a-career-ops> <ruta-a-ats-scrapers> <ruta-a-portales-empleo>
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildDirectory, parseAtsScrapersCsv, parsePortalesEmpleo, serializeDirectory, type CareerOpsRow } from "../src/lib/ingest/employerImport";
import { ATS_SOURCES } from "../src/lib/ingest/sources";

const [careerOps, atsScrapers, portalesEmpleo] = process.argv.slice(2);
if (!careerOps || !atsScrapers || !portalesEmpleo) {
    console.error("Uso: npx tsx scripts/import-employers.ts <ruta-a-career-ops> <ruta-a-ats-scrapers> <ruta-a-portales-empleo>");
    process.exit(1);
}

const commit = (repo: string) => execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

// Las empresas de HiringRoom salen solo de portales-empleo
const LISTED_ATS = ATS_SOURCES.filter((ats) => ats !== "hiringroom");

const careerOpsRows: CareerOpsRow[] = LISTED_ATS.flatMap((ats) => {
    const dir = join(careerOps, "employers", "boards", ats);
    return readdirSync(dir)
        .filter((file) => file.endsWith(".ndjson"))
        .sort()
        .flatMap((file) =>
            readFileSync(join(dir, file), "utf8")
                .split("\n")
                .filter((line) => line.trim())
                .map((line) => JSON.parse(line) as CareerOpsRow)
        );
});

const atsScrapersRows = LISTED_ATS.flatMap((ats) =>
    parseAtsScrapersCsv(ats, readFileSync(join(atsScrapers, "ats-companies", `${ats}.csv`), "utf8"))
);

const version = { "career-ops": commit(careerOps), "ats-scrapers": commit(atsScrapers), "portales-empleo": commit(portalesEmpleo) };
const { rows, discarded } = buildDirectory(
    careerOpsRows,
    atsScrapersRows,
    parsePortalesEmpleo(readFileSync(join(portalesEmpleo, "README.md"), "utf8"))
);
const out = resolve(import.meta.dirname, "..", "src", "data");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "employers.json"), serializeDirectory(version, rows));

for (const ats of ATS_SOURCES) console.log(`${ats}: ${rows.filter(([source]) => source === ats).length}`);
console.log(`Total: ${rows.length}`);
console.log("Descartadas:", discarded);
