// Arma src/data/employers.json, el directorio de empresas para seguir, a partir de dos repos abiertos clonados
// aparte: career-ops (employers/boards, CC BY 4.0) y ats-scrapers (ats-companies, MIT). Solo lee sus datos; no
// ejecuta nada de ellos. Los avisos de licencia están en THIRD_PARTY_NOTICES.md.
// Uso: npx tsx scripts/import-employers.ts <ruta-a-career-ops> <ruta-a-ats-scrapers>
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildDirectory, parseCsv, serializeDirectory, type AtsScrapersRow, type CareerOpsRow } from "../src/lib/ingest/employerImport";
import { ATS_SOURCES } from "../src/lib/ingest/sources";

const [careerOps, atsScrapers] = process.argv.slice(2);
if (!careerOps || !atsScrapers) {
    console.error("Uso: npx tsx scripts/import-employers.ts <ruta-a-career-ops> <ruta-a-ats-scrapers>");
    process.exit(1);
}

const commit = (repo: string) => execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const careerOpsRows: CareerOpsRow[] = ATS_SOURCES.flatMap((ats) => {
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

const atsScrapersRows = ATS_SOURCES.flatMap((ats) =>
    parseCsv(readFileSync(join(atsScrapers, "ats-companies", `${ats}.csv`), "utf8")).map(
        (row) => ({ ats, name: row.name, slug: row.slug, url: row.url }) as AtsScrapersRow
    )
);

const version = { "career-ops": commit(careerOps), "ats-scrapers": commit(atsScrapers) };
const { rows, discarded } = buildDirectory(careerOpsRows, atsScrapersRows);
const out = resolve(import.meta.dirname, "..", "src", "data");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "employers.json"), serializeDirectory(version, rows));

for (const ats of ATS_SOURCES) console.log(`${ats}: ${rows.filter(([source]) => source === ats).length}`);
console.log(`Total: ${rows.length}`);
console.log("Descartadas:", discarded);
