# Plan: estadísticas de la búsqueda y respuestas más naturales

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que KeyWords guarde qué trae cada portal en cada búsqueda y muestre qué rinde (ofertas, filtros, envíos, entrevistas), y que las cartas y respuestas que completa Claude suenen a una persona y no a una IA.

**Architecture:** La búsqueda (`runJobSearch`) ya decide qué pasa con cada oferta pero solo guarda una frase de resumen. Se le agrega el registro de cada oferta en una tabla nueva (`IngestedOffer`) y de cada corrida (`SearchRun`), más una capa de funciones puras que resumen esos datos para una página nueva (`/user/stats`) y una herramienta MCP (`get_search_stats`). Para las respuestas se centraliza en un módulo (`voice.ts`) la guía de redacción y la lista de muletillas de IA; la usan la generación de cartas (con un reintento si aparecen), `get_candidate` (para que Claude escriba igual) y la skill `/postular`. Las plantillas distinguen las que se copian tal cual de las que se adaptan, y cada respuesta enviada registra de dónde salió.

**Tech Stack:** Next.js 16 (App Router, server actions, server components), Prisma 5.10 + PostgreSQL (Neon), Zod 4, Vitest 5, Tailwind 4, componentes ui existentes (`Table`, `Badge`, `Button`).

**Spec:** la sección "Especificación" de este mismo documento.

---

## Especificación

### Problema

- `runJobSearch` revisa unas 500 ofertas por día y solo guarda una frase en `JobSearchSettings.lastResult`. No queda registro de qué portal trajo qué, cuántas eran de tus puestos, por qué se descartaron ni cuáles terminaron en entrevista.
- Las ofertas que no son de tus puestos se saltean sin registrar (`continue` antes de `matchedRole++`). No se puede saber qué roles publican los portales que vos no seguís (la lección del rol "Software Developer" del plan de postulaciones).
- Cuando la cola llega al máximo por búsqueda (`maxPerRun`) el loop corta con `break` y las ofertas restantes ni se evalúan.
- Las respuestas tipo son texto plano. No distinguen un dato (sueldo, visa) de un texto libre (por qué querés trabajar acá), no se sabe cuántas veces se usó cada una ni qué preguntas nuevas se repiten sin plantilla.
- La carta la escribe la IA gratuita con un prompt que ya pide tono natural, pero nadie controla el resultado: salen muletillas típicas de IA ("I am thrilled", "me dirijo a ustedes", "leverage") que un reclutador reconoce.

### Qué se construye

**Parte A: estadísticas de la búsqueda**

1. Tabla `SearchRun`: una fila por búsqueda real (cron, "Buscar ahora" o `search_now`; las pruebas de filtros no se guardan) con totales, duración, errores y desglose por fuente.
2. Tabla `IngestedOffer`: una fila por oferta y perfil, con portal, empresa, rol detectado, decisión (`QUEUED` entró a la cola, `PASSES` pasa pero la cola estaba llena, `REJECTED` descartada por los filtros, `OTHER_ROLE` no es de tus puestos, `IN_ACCOUNT` ya estaba en la cuenta), motivo, score y cuándo se vio por primera y última vez. Las que no se ven en 90 días se borran.
3. La búsqueda registra TODAS las ofertas que llegaron y sigue evaluando después de llenar la cola: las que pasan quedan como `PASSES` y entran en la próxima búsqueda.
4. Página `/user/stats` ("Portales y resultados") con período de 7, 30 o 90 días (30 por defecto):
   - Embudo: ofertas nuevas → de tus puestos → pasan los filtros → en cola → aprobadas → enviadas → entrevistas.
   - Ranking de portales: ofertas, de tus puestos, pasan filtros, en cola, enviadas, entrevistas, % de aprovechamiento y error de la última búsqueda.
   - Motivos de descarte agrupados sin números ("Pide 7 años" y "Pide 8 años" cuentan juntos).
   - Empresas que más publican de tus puestos, con el board de ATS si se puede seguir.
   - Roles que publican los portales, marcando cuáles seguís.
   - Últimas 14 búsquedas.
   - Respuestas: cuántas salieron de plantilla, adaptadas o nuevas; plantillas más usadas; preguntas que se repiten sin plantilla.
5. Herramienta MCP `get_search_stats` con los mismos datos, para la revisión semanal en el chat.
6. En la cola, pestaña "Enviadas por Claude": botones "Me llamaron a entrevista" y "Me rechazaron". Sin eso el embudo no tiene datos de resultado.

**Parte B: respuestas y cartas más naturales**

1. Módulo `voice.ts`: guía de redacción (texto fijo) y lista de muletillas de IA con su detector.
2. El prompt de la carta incluye la guía y la lista. Si la carta generada tiene muletillas se reintenta una vez pidiendo evitarlas; se guarda la mejor de las dos, y siempre se guarda una.
3. `AnswerTemplate.mode`: `VERBATIM` (se copia tal cual, traducida si hace falta) o `ADAPT` (Claude la reescribe para la oferta sin cambiar los datos). `ApplicationAnswer.origin`: `TEMPLATE`, `ADAPTED`, `NEW` (la respondió el usuario en el chat) o `AGENT` (la escribió Claude desde el CV).
4. Herramientas MCP: `list_answer_templates` devuelve `mode`, `usedCount` y `lastAdapted`; `save_answer_template` acepta `mode`; `record_result` acepta `origin` por respuesta; `get_candidate` devuelve `writingGuide`.
5. Pantalla de plantillas: casilla "Claude la adapta a cada oferta" y "usada N veces".
6. Skill `/postular` (repo `KW-Claude-Plugin`): cómo usar `mode`, `writingGuide` y `origin`.

### Qué no se hace

- No se agregan librerías de gráficos: las barras son `div` con ancho en %, como en `DemandRanking`.
- No se generan respuestas con la IA gratuita durante `/postular`: Claude escribe mejor; el servidor solo le da la guía y los ejemplos.
- No se tocan los filtros ni las fuentes de ofertas.
- No se modifica el dashboard de keywords (`StatsDashboard`).

Las dos partes son independientes: cada una tiene su migración y se puede hacer y desplegar por separado. Conviene hacer primero la A.

---

## Restricciones globales

- **Next.js 16 no es el que conocés.** Antes de tocar páginas, acciones o rutas leé: `node_modules/next/dist/docs/01-app/01-getting-started/03-layouts-and-pages.md` (`searchParams` es una `Promise`, ver el ejemplo en `src/app/login/oauth-error/page.tsx`), `01-getting-started/06-fetching-data.md`, `02-guides/server-actions.md` y `03-api-reference/04-functions/after.md`.
- **Base de datos: la migración la corre el usuario.** Claude escribe el `schema.prisma` y el `migration.sql`, corre `pnpm exec prisma generate` (no toca la base) y los tests con mocks. Nunca corre `prisma migrate dev`, `migrate deploy`, `db push` ni scripts contra `DATABASE_URL`. El código que necesita columnas nuevas se pushea solo después de que el usuario pegue la salida de `migrate deploy` diciendo que se aplicó.
- Si `prisma generate` falla con `EPERM`, hay un `next dev` colgado que bloquea el motor: Claude lo encuentra (`Get-NetTCPConnection -LocalPort 3000`) y lo cierra (`taskkill /T /F /PID <pid>`); no se lo pide al usuario.
- **Lo que corre el CI** (`.github/workflows/ci.yml`) y tiene que pasar antes de cada commit: `pnpm test`, `pnpm exec tsc --noEmit`, `pnpm exec eslint`.
- **Tests:** Vitest, archivos `*.test.ts` al lado del código, nombres de tests en español como los existentes, Prisma y módulos de servidor mockeados con `vi.mock` (ver `src/lib/ingest/run.test.ts` y `src/lib/agent/tools.test.ts`). Los módulos con `import "server-only"` se mockean con `vi.mock("server-only", () => ({}))`.
- **Textos:** español rioplatense con "vos", mismo tono de la app ("Aprobá", "Cargá tu CV"). Comentarios del código en español. Seguí la indentación del archivo que tocás (4 espacios en `src/lib`, la que tenga cada componente).
- **Commits:** uno por tarea, en español, formato `tipo(ámbito): qué hace` como el historial (`feat(ingest): …`, `feat(stats): …`). Terminalos con la línea `Co-Authored-By:` del modelo que ejecuta, la que indica el system-reminder de la sesión.
- **Rama:** `feature/agent-postulaciones` (es lo que está en producción). No hacer merge ni push hasta la sección "Quién hace qué".
- **Valores fijos:** retención de ofertas 90 días; períodos 7, 30 y 90 días (30 por defecto); 14 búsquedas en el historial; 15 empresas y 10 roles en los rankings; una pregunta "se repite" a partir de 2 veces; un solo reintento de carta; la carta sigue siendo de 80 a 130 palabras.
- **Repo externo:** la skill vive en `G:\KeyWords\KW-Claude-Plugin\plugins\keywords\skills\postular\SKILL.md` y la copia instalada en `C:\Users\Kyriokes\.claude\skills\postular\SKILL.md`. Solo se toca en la tarea B6.

## Puntos de revisión

Lo que la especificación implica y hay que probar aunque no esté escrito. Cada punto tiene su test en la tarea que se indica.

1. **Un portal falla en una búsqueda (404, timeout).** El ranking no debe mostrar "0 ofertas" como si el portal no publicara: muestra el error de la última búsqueda y conserva los números del período. Tests: A2 ("anota el error de la fuente que falló"), A4 ("muestra el error de la última búsqueda por portal").
2. **Cambian los filtros o los puestos deseados.** Una oferta que ayer fue `OTHER_ROLE` o `REJECTED` y hoy entra a la cola actualiza su fila (decisión, motivo, score) sin duplicarse y sin perder `firstSeenAt`. Test: A3 ("crea las nuevas y actualiza las conocidas agrupadas por decisión").
3. **Motivos con números o lugares.** "Pide 7 años de experiencia", "Match 32% (mínimo 40%)" y "Solo para USA" tienen que agruparse en una categoría cada uno, o el listado de motivos es inútil. Test: A4 ("agrupa los motivos que llevan números o lugares").
4. **La carta sigue con muletillas después del reintento, o el reintento falla.** Igual se guarda la primera versión: una oferta aprobada nunca queda sin carta por culpa del control. Tests: B2 ("si el reintento no mejora, guarda la primera versión", "si el reintento falla, guarda la primera versión").
5. **La cola se llena (`maxPerRun`).** Las ofertas que pasan los filtros y no entraron no desaparecen: quedan como `PASSES`, se avisa en el resumen y entran en la próxima búsqueda. Test: A2 ("sigue evaluando cuando la cola se llena y anota las que quedan para la próxima").

---

## Mapa de archivos

**Parte A**

| Archivo | Qué hace |
|---|---|
| `prisma/schema.prisma` (modificar) | Modelos `SearchRun` e `IngestedOffer`, relaciones en `Profile`. |
| `prisma/migrations/20261021120000_search_stats/migration.sql` (crear) | SQL de los dos modelos, escrito a mano. |
| `src/lib/ingest/stats.ts` (crear) + `stats.test.ts` | Tipos y constantes de las estadísticas; `sourceOf`, `sourceLabel`, `emptySourceStats`. Sin Prisma: lo pueden importar componentes. |
| `src/lib/ingest/record.ts` (crear) + `record.test.ts` | Guarda en la base la corrida y las ofertas. `server-only`. |
| `src/lib/ingest/run.ts` (modificar) + `run.test.ts` | Registra cada oferta, cuenta por fuente, sigue después de llenar la cola, guarda la corrida. |
| `src/app/api/cron/job-search/route.ts`, `src/actions/job-search-actions.ts`, `src/lib/agent/tools.ts` (modificar) | Pasan el `trigger` (`CRON`, `MANUAL`, `AGENT`). |
| `src/lib/stats/searchStats.ts` (crear) + `searchStats.test.ts` | Funciones puras que resumen ofertas, postulaciones y respuestas. |
| `src/lib/stats/searchStatsQuery.ts` (crear) | Lee la base y arma `SearchStats`. `server-only`. |
| `src/actions/search-stats-actions.ts` (crear) | Server action `getSearchStats`. |
| `src/app/user/stats/page.tsx`, `src/components/stats/SearchStatsView.tsx` (crear) | La página. |
| `src/components/Navbar.tsx`, `src/app/user/queue/page.tsx`, `README.md` (modificar) | Links y documentación. |
| `src/lib/agent/tools.ts` (modificar) + `tools.test.ts` | Herramienta `get_search_stats`. |
| `src/components/QueueBoard.tsx` (modificar) | Botones de entrevista y rechazo en "Enviadas por Claude". |

**Parte B**

| Archivo | Qué hace |
|---|---|
| `src/lib/applications/voice.ts` (crear) + `voice.test.ts` | `WRITING_GUIDE`, `AI_TELLS`, `findAiTells`. |
| `src/lib/applications/prepare.ts` (modificar) + `prepare.test.ts` | El prompt usa la guía y acepta `avoid`. |
| `src/lib/applications/coverLetter.ts` (modificar) + `coverLetter.test.ts` (crear) | Reintento cuando hay muletillas. |
| `prisma/schema.prisma` (modificar), `prisma/migrations/20261021130000_answer_modes/migration.sql` (crear) | `AnswerTemplate.mode`, `ApplicationAnswer.origin`. |
| `src/lib/validation.ts` (modificar) + `validation.test.ts` | `ANSWER_MODES`, `ANSWER_ORIGINS`, `mode` en el schema de plantillas. |
| `src/lib/agent/tools.ts` (modificar) + `tools.test.ts` | `mode`, `usedCount`, `lastAdapted`, `origin`, `writingGuide`. |
| `src/actions/template-actions.ts`, `src/components/TemplatesManager.tsx` (modificar) | Casilla de modo y "usada N veces". |
| `KW-Claude-Plugin/.../postular/SKILL.md` (modificar, otro repo) + copia instalada | Instrucciones nuevas para Claude. |

---

# Parte A: estadísticas de la búsqueda

### Tarea A1: modelos, migración y tipos base

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261021120000_search_stats/migration.sql`
- Create: `src/lib/ingest/stats.ts`
- Test: `src/lib/ingest/stats.test.ts`

**Interfaces:**
- Consumes: `IngestedJob`, `ATS_SOURCES`, `SOURCE_LABELS` de `src/lib/ingest/sources.ts`.
- Produces (en `src/lib/ingest/stats.ts`, sin `server-only` ni Prisma):

```ts
export const RUN_TRIGGERS = ["CRON", "MANUAL", "AGENT"] as const;
export type RunTrigger = typeof RUN_TRIGGERS[number];

export const OFFER_DECISIONS = ["QUEUED", "PASSES", "REJECTED", "OTHER_ROLE", "IN_ACCOUNT"] as const;
export type OfferDecision = typeof OFFER_DECISIONS[number];
export const DECISION_LABELS: Record<OfferDecision, string> = {
    QUEUED: "Entró a la cola",
    PASSES: "Pasa los filtros; entra en la próxima búsqueda",
    REJECTED: "Descartada por los filtros",
    OTHER_ROLE: "No es de tus puestos",
    IN_ACCOUNT: "Ya estaba en tu cuenta",
};

/** Qué pasó con una fuente en una búsqueda. `fetched` cuenta repetidas; `fresh`, las que no estaban en la cuenta. */
export interface SourceStats { fetched: number; fresh: number; matchedRole: number; passed: number; rejected: number; error: string | null }
export function emptySourceStats(): SourceStats;

/** "greenhouse" + "stripe" para las de ATS (el board es lo que va antes del primer ":" en externalId); board null para los agregadores. */
export function sourceOf(job: Pick<IngestedJob, "source" | "externalId">): { source: string; board: string | null };
/** Nombre para mostrar: los de SOURCE_LABELS, "manual" → "Cargadas a mano", "agent" → "Cargadas desde Claude", null → "Sin origen", otro → tal cual. */
export function sourceLabel(source: string | null): string;

/** Lo que la búsqueda registra de cada oferta que llegó. */
export interface IngestedOfferInput {
    externalId: string; // igual que JobApplication.externalId: "remotive:123", "greenhouse:stripe:456"
    source: string;
    board: string | null;
    title: string;
    company: string | null;
    location: string | null;
    url: string;
    roleName: string | null;
    seniority: string | null;
    decision: OfferDecision;
    reason: string | null;
    score: number | null;
}
```

- [ ] **Paso 1: escribir el test de `sourceOf` y `sourceLabel`**

```ts
import { describe, expect, it } from "vitest";
import { emptySourceStats, sourceLabel, sourceOf } from "./stats";

describe("sourceOf", () => {
    it("separa el board de las fuentes de ATS", () => {
        expect(sourceOf({ source: "greenhouse", externalId: "stripe:456" })).toEqual({ source: "greenhouse", board: "stripe" });
        expect(sourceOf({ source: "smartrecruiters", externalId: "endava:ab:12" })).toEqual({ source: "smartrecruiters", board: "endava" });
    });
    it("los agregadores no tienen board", () => {
        expect(sourceOf({ source: "remotive", externalId: "123" })).toEqual({ source: "remotive", board: null });
    });
});

describe("sourceLabel", () => {
    it("usa el nombre del portal y nombra los orígenes manuales", () => {
        expect(sourceLabel("getonbrd")).toBe("Get on Board (LatAm)");
        expect(sourceLabel("manual")).toBe("Cargadas a mano");
        expect(sourceLabel("agent")).toBe("Cargadas desde Claude");
        expect(sourceLabel(null)).toBe("Sin origen");
        expect(sourceLabel("otro")).toBe("otro");
    });
});

describe("emptySourceStats", () => {
    it("arranca todo en cero y sin error", () => {
        expect(emptySourceStats()).toEqual({ fetched: 0, fresh: 0, matchedRole: 0, passed: 0, rejected: 0, error: null });
    });
});
```

- [ ] **Paso 2: correr el test y ver que falla**

Run: `pnpm vitest run src/lib/ingest/stats.test.ts`
Expected: FAIL, el módulo `./stats` no existe.

- [ ] **Paso 3: crear `src/lib/ingest/stats.ts`** con lo del bloque Interfaces. `sourceOf` usa `(ATS_SOURCES as readonly string[]).includes(job.source)` para decidir si hay board.

- [ ] **Paso 4: correr el test y ver que pasa**

Run: `pnpm vitest run src/lib/ingest/stats.test.ts`
Expected: PASS (3 tests).

- [ ] **Paso 5: agregar los modelos al `schema.prisma`**, en una sección nueva "MÓDULO 2C: ESTADÍSTICAS DE LA BÚSQUEDA" debajo de `JobSearchSettings`, y las relaciones `searchRuns SearchRun[]` e `ingestedOffers IngestedOffer[]` en `Profile`:

```prisma
// Una búsqueda que se corrió de verdad (cron, "Buscar ahora" o el agente). Las pruebas de filtros no se guardan.
model SearchRun {
  id          String   @id @default(cuid())
  startedAt   DateTime @default(now())
  durationMs  Int
  trigger     String // Quién la disparó; valores en src/lib/ingest/stats.ts (RUN_TRIGGERS)
  fetched     Int // Ofertas que llegaron de todas las fuentes, sin repetir dentro de la búsqueda
  fresh       Int // De esas, las que no estaban en la cuenta
  matchedRole Int
  filtered    Int
  created     Int
  deferred    Int      @default(0) // Pasan los filtros pero la cola ya estaba llena
  bySource    Json // { [fuente]: SourceStats } de src/lib/ingest/stats.ts; la clave es "remotive" o "greenhouse:stripe"
  errors      String[]

  profileId String
  profile   Profile @relation(fields: [profileId], references: [id], onDelete: Cascade)

  @@index([profileId, startedAt])
}

// Cada oferta que llegó de un portal, se haya quedado en la cola o no. Una fila por oferta y perfil.
model IngestedOffer {
  id          String   @id @default(cuid())
  externalId  String // Igual que JobApplication.externalId
  source      String // Portal o ATS ("remotive", "greenhouse")
  board       String? // Empresa en el ATS ("stripe"); null en los agregadores
  title       String
  company     String?
  location    String?
  url         String
  roleName    String? // Rol del diccionario, si el título se clasificó
  seniority   String?
  decision    String // Qué pasó con ella; valores en src/lib/ingest/stats.ts (OFFER_DECISIONS)
  reason      String? // Motivo del descarte, el mismo texto que muestra "Probar filtros"
  score       Int?
  firstSeenAt DateTime @default(now())
  lastSeenAt  DateTime @default(now())
  timesSeen   Int      @default(1)

  profileId String
  profile   Profile @relation(fields: [profileId], references: [id], onDelete: Cascade)

  @@unique([profileId, externalId])
  @@index([profileId, firstSeenAt])
  @@index([profileId, lastSeenAt])
}
```

- [ ] **Paso 6: generar el SQL sin tocar la base**

```bash
git show HEAD:prisma/schema.prisma > "$TEMP/schema.before.prisma" && pnpm exec prisma migrate diff --from-schema-datamodel "$TEMP/schema.before.prisma" --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/20261021120000_search_stats/migration.sql
```

Después agregá al principio del archivo el comentario, como en las migraciones anteriores:
`-- Estadísticas de la búsqueda: cada corrida y cada oferta que llegó de un portal, se haya quedado en la cola o no. Tablas nuevas; no toca datos existentes.`
Revisá que el SQL solo tenga `CREATE TABLE`, `CREATE INDEX` y `ADD CONSTRAINT`.

- [ ] **Paso 7: regenerar el cliente y chequear tipos**

Run: `pnpm exec prisma generate && pnpm exec tsc --noEmit`
Expected: sin errores.

- [ ] **Paso 8: commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261021120000_search_stats src/lib/ingest/stats.ts src/lib/ingest/stats.test.ts
git commit -m "feat(stats): modelos para registrar cada búsqueda y cada oferta que llega"
```

### Tarea A2: la búsqueda registra todas las ofertas y sigue después de llenar la cola

**Files:**
- Modify: `src/lib/ingest/run.ts`
- Test: `src/lib/ingest/run.test.ts`

**Interfaces:**
- Consumes: `IngestedOfferInput`, `SourceStats`, `emptySourceStats`, `sourceOf` (A1).
- Produces: `SearchRunResult` suma estos campos, que usan A3 y A4:

```ts
export interface SearchRunResult {
    fetched: number;
    fresh: number;       // nuevo: las que no estaban en la cuenta
    matchedRole: number;
    filtered: number;
    created: number;
    deferred: number;    // nuevo: pasan los filtros pero la cola ya estaba llena
    decisions: SearchDecision[];
    errors: string[];
    summary: string;
    offers: IngestedOfferInput[];                 // nuevo: TODAS las ofertas, sin tope
    bySource: Record<string, SourceStats>;        // nuevo: clave = label del pedido ("remotive", "greenhouse:stripe")
}
```

Reglas del loop, en orden, para cada oferta (sin cambiar lo que ya hace con los filtros):
- Clave de fuente: `const { source, board } = sourceOf(job)` y label `board ? \`${source}:${board}\` : source`. Toda oferta suma `fetched` en su fuente.
- Ya estaba en la cuenta (`seen`): se registra con `decision: "IN_ACCOUNT"`, `reason: null`, `roleName: null`; no suma `fresh`; sigue con la próxima. No entra en `decisions` ni en `filtered`.
- Si no estaba: suma `fresh`. Se clasifica el título. Si el rol no es deseado: `decision: "OTHER_ROLE"` con el `roleName` y `seniority` que devolvió el clasificador (aunque sea null). No entra en `decisions`.
- Lo que sigue (bloqueos, stack del título, score) queda igual, pero cada `decide(...)` además registra la oferta y suma `rejected` o `passed` en su fuente.
- La cola llena **no corta el loop**: con `result.created >= settings.maxPerRun` (o cuando `createApplicationForProfile` devuelve `LIMIT_REACHED`) la oferta que pasa se registra como `PASSES`, suma `deferred` y `passed`, y no se crea. En modo prueba sigue siendo `PASSES` sin sumar `deferred`.
- La fuente que falló al pedir queda en `bySource[label]` con `error` igual al mensaje (`error.message`) y los demás contadores en cero.
- Resumen: el texto actual no cambia. Si `deferred > 0` se le agrega, con un espacio, `1 más pasa los filtros y entra en la próxima búsqueda.` o `N más pasan los filtros y entran en la próxima búsqueda.`

- [ ] **Paso 1: agregar los tests al `describe("runJobSearch")`** de `run.test.ts` (usa los mocks y el helper `job()` que ya están):

```ts
    it("registra todas las ofertas que llegaron con su decisión y cuenta por fuente", async () => {
        const result = await runJobSearch("profile-1", settings);

        expect(result.offers.map((offer) => [offer.externalId, offer.decision, offer.reason])).toEqual([
            ["remotive:1", "QUEUED", null],
            ["remotive:2", "REJECTED", "Solo para USA"],
            ["remotive:3", "REJECTED", "Match 33% (mínimo 60%)"],
            ["remotive:4", "QUEUED", null],
        ]);
        expect(result.offers[0]).toMatchObject({ source: "remotive", board: null, company: "Acme", roleName: "Full Stack Developer", score: 100 });
        expect(result.fresh).toBe(4);
        expect(result.bySource).toEqual({ remotive: { fetched: 4, fresh: 4, matchedRole: 4, passed: 2, rejected: 2, error: null } });
    });

    it("registra las de otros puestos con el rol detectado, sin contarlas como descartadas", async () => {
        db.position.findMany.mockResolvedValue([{ title: "Backend Developer" }]);

        const result = await runJobSearch("profile-1", settings);

        expect(create).not.toHaveBeenCalled();
        expect(result.offers.every((offer) => offer.decision === "OTHER_ROLE" && offer.roleName === "Full Stack Developer")).toBe(true);
        expect(result.decisions).toEqual([]);
        expect(result).toMatchObject({ matchedRole: 0, filtered: 0, bySource: { remotive: expect.objectContaining({ fresh: 4, matchedRole: 0 }) } });
    });

    it("registra las que ya estaban en la cuenta sin volver a evaluarlas", async () => {
        db.jobApplication.findMany.mockResolvedValue([{ externalId: "remotive:1", link: "https://remotive.com/1" }]);

        const result = await runJobSearch("profile-1", settings);

        expect(result.offers[0]).toMatchObject({ externalId: "remotive:1", decision: "IN_ACCOUNT", roleName: null });
        expect(result.fresh).toBe(3);
        expect(result.bySource.remotive).toMatchObject({ fetched: 4, fresh: 3 });
    });

    it("sigue evaluando cuando la cola se llena y anota las que quedan para la próxima", async () => {
        const result = await runJobSearch("profile-1", { ...settings, maxPerRun: 1 });

        expect(create).toHaveBeenCalledTimes(1);
        expect(result.offers.map((offer) => offer.decision)).toEqual(["QUEUED", "REJECTED", "REJECTED", "PASSES"]);
        expect(result.deferred).toBe(1);
        expect(result.summary).toBe(
            "4 ofertas revisadas, 4 de tus puestos, 2 descartadas por los filtros, 1 nuevas en la cola. 1 más pasa los filtros y entra en la próxima búsqueda."
        );
    });

    it("anota el error de la fuente que falló", async () => {
        fetchAggregator.mockRejectedValue(new Error("503 Service Unavailable"));

        const result = await runJobSearch("profile-1", settings);

        expect(result.bySource).toEqual({ remotive: { fetched: 0, fresh: 0, matchedRole: 0, passed: 0, rejected: 0, error: "503 Service Unavailable" } });
        expect(result.offers).toEqual([]);
    });
```

Para el score de "remotive:3": la descripción `REACT GO RUST` tiene 3 keywords y el CV mockeado tiene `react`, así que el match es 33% y, por ser Senior con política FLEXIBLE, el mínimo es 60.

- [ ] **Paso 2: correr y ver que fallan**

Run: `pnpm vitest run src/lib/ingest/run.test.ts`
Expected: FAIL en los 5 tests nuevos (`offers`, `bySource`, `fresh`, `deferred` no existen); los anteriores siguen en verde.

- [ ] **Paso 3: implementar en `run.ts`** siguiendo las reglas del bloque Interfaces. Agregá un helper interno `record(job, offer: Omit<IngestedOfferInput, "externalId" | "source" | "board" | "title" | "company" | "location" | "url">)` que arma la fila, la pushea a `result.offers` y actualiza `bySource`; `decide()` lo llama además de lo que ya hace. Reemplazá el `break` por una bandera `queueFull`.

- [ ] **Paso 4: correr todos los tests del archivo**

Run: `pnpm vitest run src/lib/ingest/run.test.ts`
Expected: PASS, incluidos los anteriores (los resúmenes existentes no cambian porque en esos casos `deferred` es 0).

- [ ] **Paso 5: tipos y lint**

Run: `pnpm exec tsc --noEmit && pnpm exec eslint src/lib/ingest`
Expected: sin errores.

- [ ] **Paso 6: commit**

```bash
git add src/lib/ingest/run.ts src/lib/ingest/run.test.ts
git commit -m "feat(ingest): registrar cada oferta que llega y seguir evaluando con la cola llena"
```

### Tarea A3: guardar la corrida y las ofertas en la base

**Files:**
- Create: `src/lib/ingest/record.ts`
- Test: `src/lib/ingest/record.test.ts`
- Modify: `src/lib/ingest/run.ts` (`runAndRecord`, `runSavedSearch`), `src/lib/ingest/run.test.ts`
- Modify: `src/app/api/cron/job-search/route.ts`, `src/actions/job-search-actions.ts`, `src/lib/agent/tools.ts` (`searchNow`), `src/lib/agent/tools.test.ts`

**Interfaces:**
- Consumes: `SearchRunResult` (A2), `RunTrigger`, `IngestedOfferInput` (A1).
- Produces (en `src/lib/ingest/record.ts`, con `import "server-only"`):

```ts
export const OFFER_RETENTION_DAYS = 90;

/**
 * Crea las ofertas que no existen (un createMany con skipDuplicates) y actualiza las conocidas. Primero un updateMany
 * para las IN_ACCOUNT, que solo renuevan lastSeenAt y timesSeen; después un updateMany por cada grupo
 * (decision, reason, score), en el orden en que aparece cada grupo. firstSeenAt y roleName no se tocan. Sin ofertas no consulta nada.
 */
export async function upsertIngestedOffers(profileId: string, offers: IngestedOfferInput[], now?: Date): Promise<{ created: number; updated: number }>;

/**
 * Guarda la corrida (startedAt lo pone la base), registra sus ofertas y borra las que no se vieron en OFFER_RETENTION_DAYS.
 * `now` solo se usa para las fechas de las ofertas y el corte del borrado.
 */
export async function saveSearchRun(profileId: string, trigger: RunTrigger, result: SearchRunResult, durationMs: number, now?: Date): Promise<void>;
```

Y en `run.ts`:

```ts
export async function runAndRecord(profileId: string, settings: SearchSettingsInput, cache?: FetchCache, trigger?: RunTrigger /* default "CRON" */): Promise<SearchRunResult>;
export async function runSavedSearch(profileId: string, trigger: RunTrigger): Promise<ActionResult<{ summary: string; created: number }>>;
```

`runAndRecord` mide `durationMs` alrededor de `runJobSearch`, actualiza `JobSearchSettings` como hoy y después llama a `saveSearchRun` dentro de un `try/catch` que solo hace `console.error("Search stats not saved:", error)`: las estadísticas nunca rompen la búsqueda. El cron pasa `"CRON"`, `runJobSearchNow` pasa `"MANUAL"` y la herramienta `search_now` pasa `"AGENT"`.

- [ ] **Paso 1: escribir `record.test.ts`**

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
    ingestedOffer: { findMany: vi.fn(), createMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    searchRun: { create: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { saveSearchRun, upsertIngestedOffers } from "./record";
import type { IngestedOfferInput } from "./stats";
import type { SearchRunResult } from "./run";

const NOW = new Date("2026-10-21T12:00:00.000Z");
const offer = (externalId: string, fields: Partial<IngestedOfferInput> = {}): IngestedOfferInput => ({
    externalId, source: "remotive", board: null, title: "Full Stack Developer", company: "Acme", location: "Worldwide",
    url: `https://remotive.com/${externalId}`, roleName: "Full Stack Developer", seniority: null, decision: "QUEUED", reason: null, score: 70, ...fields,
});

beforeEach(() => {
    vi.clearAllMocks();
    db.ingestedOffer.createMany.mockResolvedValue({ count: 1 });
    db.ingestedOffer.updateMany.mockResolvedValue({ count: 1 });
});

describe("upsertIngestedOffers", () => {
    it("crea las nuevas y actualiza las conocidas agrupadas por decisión", async () => {
        db.ingestedOffer.findMany.mockResolvedValue([{ externalId: "remotive:1" }, { externalId: "remotive:2" }, { externalId: "remotive:3" }]);

        const result = await upsertIngestedOffers("profile-1", [
            offer("remotive:1", { decision: "IN_ACCOUNT", roleName: null, score: null }),
            offer("remotive:2", { decision: "REJECTED", reason: "Solo para USA", score: null }),
            offer("remotive:3", { decision: "REJECTED", reason: "Solo para USA", score: null }),
            offer("remotive:4"),
        ], NOW);

        expect(db.ingestedOffer.createMany).toHaveBeenCalledWith({
            data: [expect.objectContaining({ profileId: "profile-1", externalId: "remotive:4", decision: "QUEUED", firstSeenAt: NOW, lastSeenAt: NOW })],
            skipDuplicates: true,
        });
        expect(db.ingestedOffer.updateMany.mock.calls).toEqual([
            [{ where: { profileId: "profile-1", externalId: { in: ["remotive:1"] } }, data: { lastSeenAt: NOW, timesSeen: { increment: 1 } } }],
            [{
                where: { profileId: "profile-1", externalId: { in: ["remotive:2", "remotive:3"] } },
                data: { lastSeenAt: NOW, timesSeen: { increment: 1 }, decision: "REJECTED", reason: "Solo para USA", score: null },
            }],
        ]);
        expect(result).toEqual({ created: 1, updated: 3 });
    });

    it("sin ofertas no toca la base", async () => {
        expect(await upsertIngestedOffers("profile-1", [], NOW)).toEqual({ created: 0, updated: 0 });
        expect(db.ingestedOffer.findMany).not.toHaveBeenCalled();
    });
});

describe("saveSearchRun", () => {
    it("guarda la corrida con el desglose, registra las ofertas y borra las viejas", async () => {
        db.ingestedOffer.findMany.mockResolvedValue([]);
        const result = {
            fetched: 2, fresh: 2, matchedRole: 1, filtered: 0, created: 1, deferred: 0, decisions: [], errors: ["jobicy: 500"], summary: "",
            offers: [offer("remotive:1")],
            bySource: { remotive: { fetched: 2, fresh: 2, matchedRole: 1, passed: 1, rejected: 0, error: null } },
        } satisfies SearchRunResult;

        await saveSearchRun("profile-1", "CRON", result, 1234, NOW);

        expect(db.searchRun.create).toHaveBeenCalledWith({
            data: {
                profileId: "profile-1", trigger: "CRON", durationMs: 1234, fetched: 2, fresh: 2, matchedRole: 1, filtered: 0, created: 1, deferred: 0,
                bySource: result.bySource, errors: ["jobicy: 500"],
            },
        });
        expect(db.ingestedOffer.createMany).toHaveBeenCalled();
        expect(db.ingestedOffer.deleteMany).toHaveBeenCalledWith({
            where: { profileId: "profile-1", lastSeenAt: { lt: new Date("2026-07-23T12:00:00.000Z") } },
        });
    });
});
```

- [ ] **Paso 2: correr y ver que falla**

Run: `pnpm vitest run src/lib/ingest/record.test.ts`
Expected: FAIL, `./record` no existe.

- [ ] **Paso 3: crear `record.ts`** con las dos funciones. En `saveSearchRun`, `bySource` se pasa a Prisma como `Prisma.InputJsonValue` (castear `result.bySource as Prisma.InputJsonValue`, importando `type { Prisma } from "@prisma/client"`).

- [ ] **Paso 4: correr y ver que pasa**

Run: `pnpm vitest run src/lib/ingest/record.test.ts`
Expected: PASS (3 tests).

- [ ] **Paso 5: agregar a `run.test.ts` el mock de `./record` y dos tests para `runAndRecord`**

Al principio, junto a los otros mocks: `const record = vi.hoisted(() => ({ saveSearchRun: vi.fn() })); vi.mock("./record", () => record);` y en `beforeEach`: `record.saveSearchRun.mockResolvedValue(undefined);`. Importá también `runAndRecord`.

```ts
describe("runAndRecord", () => {
    it("guarda la corrida con quién la disparó", async () => {
        await runAndRecord("profile-1", settings, new Map(), "MANUAL");

        expect(db.jobSearchSettings.update).toHaveBeenCalled();
        expect(record.saveSearchRun).toHaveBeenCalledWith("profile-1", "MANUAL", expect.objectContaining({ created: 2 }), expect.any(Number));
    });

    it("si las estadísticas fallan, la búsqueda igual termina bien", async () => {
        record.saveSearchRun.mockRejectedValue(new Error("db down"));

        await expect(runAndRecord("profile-1", settings)).resolves.toMatchObject({ created: 2 });
        expect(db.jobSearchSettings.update).toHaveBeenCalled();
    });
});
```

- [ ] **Paso 6: correr y ver que fallan, implementar `runAndRecord`/`runSavedSearch` en `run.ts`, volver a correr**

Run: `pnpm vitest run src/lib/ingest/run.test.ts`
Expected: primero FAIL (`saveSearchRun` no se llama), después PASS.

- [ ] **Paso 7: pasar el trigger desde los tres llamadores**

- `src/app/api/cron/job-search/route.ts`: `runAndRecord(settings.profileId, settings, cache, "CRON")`.
- `src/actions/job-search-actions.ts`: `runSavedSearch(profileId, "MANUAL")`.
- `src/lib/agent/tools.ts` (`searchNow`): `runSavedSearch(ctx.profileId, "AGENT")`.

En `tools.test.ts`, al test que ya cubre `search_now` (buscalo con `grep -n search_now src/lib/agent/tools.test.ts`) agregale `expect(search.runSavedSearch).toHaveBeenCalledWith("profile-1", "AGENT");`. Si no hay ninguno, creá uno que llame `callTool("search_now", {})` con `search.runSavedSearch.mockResolvedValue({ ok: true, data: { summary: "ok", created: 1 } })` y haga esa misma aserción.

- [ ] **Paso 8: todo el CI local**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm exec eslint`
Expected: todo en verde.

- [ ] **Paso 9: commit**

```bash
git add src/lib/ingest src/app/api/cron/job-search/route.ts src/actions/job-search-actions.ts src/lib/agent/tools.ts src/lib/agent/tools.test.ts
git commit -m "feat(ingest): guardar cada búsqueda y sus ofertas con quién la disparó"
```

### Tarea A4: resúmenes puros para la página y la herramienta

**Files:**
- Create: `src/lib/stats/searchStats.ts`
- Test: `src/lib/stats/searchStats.test.ts`

**Interfaces:**
- Consumes: `SourceStats`, `sourceLabel`, `emptySourceStats` (A1).
- Produces (todo puro, sin Prisma):

```ts
export const STATS_PERIODS = [7, 30, 90] as const;
export type StatsPeriod = typeof STATS_PERIODS[number];
export const DEFAULT_PERIOD: StatsPeriod = 30;

export interface OfferRow { source: string; board: string | null; company: string | null; roleName: string | null; decision: string; reason: string | null; score: number | null }
export interface ApplicationRow { source: string | null; status: string; company: string | null }
export interface AnswerRow { question: string; templateId: string | null; origin: string | null }

export interface SourceRank {
    source: string; label: string;
    offers: number;        // filas del período
    ofMyRoles: number;     // QUEUED + PASSES + REJECTED
    passed: number;        // QUEUED + PASSES
    queued: number;        // QUEUED
    rejected: number;      // REJECTED
    applied: number;       // postulaciones con status APPLIED, INTERVIEW o REJECTED
    interviews: number;    // status INTERVIEW
    yield: number | null;  // Math.round(passed / ofMyRoles * 100); null si ofMyRoles es 0
    lastError: string | null; // error de la última búsqueda, sin el "(url)" final; varios boards se unen con " · " como "stripe: 404 Not Found"
}
/** Un portal por fila, también los que solo tienen postulaciones (manual, agent). Orden: ofMyRoles desc, offers desc, label. */
export function rankSources(offers: OfferRow[], applications: ApplicationRow[], lastRunBySource?: Record<string, SourceStats>): SourceRank[];

/** Agrupa un motivo de descarte quitándole números y lugares; lo que ya es una categoría vuelve igual. */
export function reasonCategory(reason: string): string;
export interface ReasonCount { label: string; count: number }
/** Separa los motivos combinados con " · ", los agrupa con reasonCategory y ordena por count desc y label. */
export function summarizeReasons(reasons: (string | null)[]): ReasonCount[];

export interface Funnel { offers: number; ofMyRoles: number; passedFilters: number; queued: number; approved: number; applied: number; interviews: number }
/** approved = status APPROVED, NEEDS_USER, APPLIED, INTERVIEW o REJECTED; applied e interviews como en SourceRank. */
export function buildFunnel(offers: OfferRow[], applications: ApplicationRow[]): Funnel;

export interface CompanyRank { company: string; offers: number; passed: number; board: string | null }
/** Solo ofertas de tus puestos; board = "source:board" de cualquier oferta de esa empresa que venga de un ATS. Orden: offers desc, company. */
export function rankCompanies(offers: OfferRow[], max?: number /* 15 */): CompanyRank[];

export interface RoleRank { role: string; offers: number; desired: boolean }
/** roleName null → "Sin clasificar"; desired = tiene alguna oferta que no sea OTHER_ROLE ni IN_ACCOUNT. Orden: offers desc, role. */
export function rankRoles(offers: OfferRow[], max?: number /* 10 */): RoleRank[];

export interface TemplateUsage { templateId: string; question: string; used: number }
export interface RepeatedQuestion { question: string; count: number }
export interface AnswerStats { total: number; byOrigin: Record<string, number>; templates: TemplateUsage[]; repeatedWithoutTemplate: RepeatedQuestion[] }
/** byOrigin usa "SIN_DATO" para origin null. Las preguntas se comparan en minúsculas, sin "¿", "?" ni ":" en los bordes y con espacios colapsados; se muestra la primera que apareció, limpia. */
export function summarizeAnswers(answers: AnswerRow[], templates: { id: string; question: string }[], minRepeats?: number /* 2 */): AnswerStats;
```

Categorías de `reasonCategory` (regex sobre el texto; la primera que coincide gana; si ninguna, devuelve el texto tal cual):

| Si empieza con / contiene | Devuelve |
|---|---|
| `Senior: pide` | `Senior con más años de los que aceptás` |
| `Pide ` + número + ` años` | `Pide más años de los que aceptás` |
| `Match ` + número + `%` | `Match bajo con el CV` |
| `Solo para ` | `Solo para otro país` |
| `Exige vivir en ` | `Exige vivir en otro país` |
| `Pide permiso de trabajo en ` | `Pide permiso de trabajo de otro país` |
| `Pide mudanza` | `Pide mudanza` |
| `El título pide ` | `El título pide un stack que no tenés` |

- [ ] **Paso 1: escribir `searchStats.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { emptySourceStats } from "@/lib/ingest/stats";
import {
    buildFunnel, rankCompanies, rankRoles, rankSources, reasonCategory, summarizeAnswers, summarizeReasons, type ApplicationRow, type OfferRow,
} from "./searchStats";

const offer = (fields: Partial<OfferRow> = {}): OfferRow => ({
    source: "remotive", board: null, company: "Acme", roleName: "Full Stack Developer", decision: "QUEUED", reason: null, score: 60, ...fields,
});
const application = (fields: Partial<ApplicationRow> = {}): ApplicationRow => ({ source: "remotive", status: "APPLIED", company: null, ...fields });

describe("reasonCategory", () => {
    it("agrupa los motivos que llevan números o lugares", () => {
        expect(reasonCategory("Pide 7 años de experiencia")).toBe("Pide más años de los que aceptás");
        expect(reasonCategory("Senior: pide 6 años")).toBe("Senior con más años de los que aceptás");
        expect(reasonCategory("Match 32% (mínimo 40%)")).toBe("Match bajo con el CV");
        expect(reasonCategory("Solo para USA, Canada")).toBe("Solo para otro país");
        expect(reasonCategory("Exige vivir en United States")).toBe("Exige vivir en otro país");
        expect(reasonCategory("Pide permiso de trabajo en the EU")).toBe("Pide permiso de trabajo de otro país");
        expect(reasonCategory("Pide mudanza sin sueldo publicado")).toBe("Pide mudanza");
        expect(reasonCategory("El título pide Go, Kubernetes")).toBe("El título pide un stack que no tenés");
    });

    it("deja igual los motivos que ya son una categoría", () => {
        for (const reason of ["Puesto de liderazgo", "Sin sueldo", "Híbrido fuera de Buenos Aires", "Presencial", "Pide ciudadanía o clearance", "Sin keywords para comparar con el CV"]) {
            expect(reasonCategory(reason)).toBe(reason);
        }
    });
});

describe("summarizeReasons", () => {
    it("separa los motivos combinados y cuenta de mayor a menor", () => {
        expect(summarizeReasons(["Solo para USA · Presencial", "Solo para Canada", null, "Pide 3 años de experiencia"])).toEqual([
            { label: "Solo para otro país", count: 2 },
            { label: "Pide más años de los que aceptás", count: 1 },
            { label: "Presencial", count: 1 },
        ]);
    });
});

describe("rankSources", () => {
    it("ordena los portales por ofertas de tus puestos y cruza con lo enviado", () => {
        const offers = [
            offer(), offer({ decision: "REJECTED", reason: "Presencial" }), offer({ decision: "OTHER_ROLE", roleName: "Marketing" }),
            offer({ source: "greenhouse", board: "stripe" }), offer({ source: "greenhouse", board: "stripe", decision: "PASSES" }), offer({ source: "greenhouse", board: "clara" }),
        ];
        const applications = [
            application({ source: "greenhouse", status: "INTERVIEW" }), application({ source: "greenhouse" }), application({ source: "manual" }),
        ];
        const lastRun = { remotive: { ...emptySourceStats(), error: "503 Service Unavailable (https://remotive.com/api/remote-jobs?limit=200)" } };

        const ranks = rankSources(offers, applications, lastRun);

        expect(ranks.map((rank) => rank.source)).toEqual(["greenhouse", "remotive", "manual"]);
        expect(ranks[0]).toEqual({ source: "greenhouse", label: "Greenhouse", offers: 3, ofMyRoles: 3, passed: 3, queued: 2, rejected: 0, applied: 2, interviews: 1, yield: 100, lastError: null });
        expect(ranks[1]).toMatchObject({ offers: 3, ofMyRoles: 2, passed: 1, queued: 1, rejected: 1, applied: 0, yield: 50 });
        expect(ranks[2]).toMatchObject({ label: "Cargadas a mano", offers: 0, ofMyRoles: 0, yield: null, applied: 1 });
    });

    it("muestra el error de la última búsqueda por portal, uniendo los boards", () => {
        const lastRun = {
            remotive: { ...emptySourceStats(), error: "503 Service Unavailable (https://remotive.com/api)" },
            "greenhouse:stripe": { ...emptySourceStats(), error: "404 Not Found (https://boards-api.greenhouse.io/v1/boards/stripe/jobs)" },
            "greenhouse:clara": { ...emptySourceStats(), fetched: 3 },
        };
        const ranks = rankSources([offer(), offer({ source: "greenhouse", board: "clara" })], [], lastRun);

        expect(ranks.find((rank) => rank.source === "remotive")?.lastError).toBe("503 Service Unavailable");
        expect(ranks.find((rank) => rank.source === "greenhouse")?.lastError).toBe("stripe: 404 Not Found");
    });
});

describe("buildFunnel", () => {
    it("cuenta cada etapa del embudo", () => {
        const offers = [offer(), offer({ decision: "PASSES" }), offer({ decision: "REJECTED" }), offer({ decision: "OTHER_ROLE" }), offer({ decision: "IN_ACCOUNT" })];
        const applications = ["APPROVED", "APPLIED", "INTERVIEW", "REJECTED", "READY", "SKIPPED"].map((status) => application({ status }));

        expect(buildFunnel(offers, applications)).toEqual({ offers: 5, ofMyRoles: 3, passedFilters: 2, queued: 1, approved: 4, applied: 3, interviews: 1 });
    });
});

describe("rankCompanies", () => {
    it("lista las empresas que más publican de tus puestos, con el board para seguirlas", () => {
        const offers = [
            offer({ company: "Clara", source: "greenhouse", board: "clara" }), offer({ company: "Clara", source: "greenhouse", board: "clara", decision: "REJECTED" }),
            offer({ company: "Acme" }), offer({ company: "Zeta", decision: "OTHER_ROLE" }), offer({ company: null }),
        ];
        expect(rankCompanies(offers)).toEqual([
            { company: "Clara", offers: 2, passed: 1, board: "greenhouse:clara" },
            { company: "Acme", offers: 1, passed: 1, board: null },
        ]);
    });
});

describe("rankRoles", () => {
    it("muestra qué roles publican los portales y cuáles seguís", () => {
        const offers = [offer(), offer({ decision: "OTHER_ROLE", roleName: "Data Engineer" }), offer({ decision: "OTHER_ROLE", roleName: "Data Engineer" }), offer({ decision: "OTHER_ROLE", roleName: null })];
        expect(rankRoles(offers)).toEqual([
            { role: "Data Engineer", offers: 2, desired: false },
            { role: "Full Stack Developer", offers: 1, desired: true },
            { role: "Sin clasificar", offers: 1, desired: false },
        ]);
    });
});

describe("summarizeAnswers", () => {
    it("resume de dónde salieron las respuestas y qué preguntas se repiten sin plantilla", () => {
        const templates = [{ id: "t1", question: "Pretensión salarial" }, { id: "t2", question: "Nivel de inglés" }];
        const answers = [
            { question: "Salary expectations", templateId: "t1", origin: "TEMPLATE" },
            { question: "Expected salary?", templateId: "t1", origin: "ADAPTED" },
            { question: "¿Por qué querés trabajar acá?", templateId: null, origin: "AGENT" },
            { question: "Por qué querés  trabajar acá", templateId: null, origin: "AGENT" },
            { question: "GitHub", templateId: null, origin: null },
        ];
        expect(summarizeAnswers(answers, templates)).toEqual({
            total: 5,
            byOrigin: { TEMPLATE: 1, ADAPTED: 1, AGENT: 2, SIN_DATO: 1 },
            templates: [{ templateId: "t1", question: "Pretensión salarial", used: 2 }, { templateId: "t2", question: "Nivel de inglés", used: 0 }],
            repeatedWithoutTemplate: [{ question: "Por qué querés trabajar acá", count: 2 }],
        });
    });
});
```

- [ ] **Paso 2: correr y ver que falla**

Run: `pnpm vitest run src/lib/stats/searchStats.test.ts`
Expected: FAIL, `./searchStats` no existe.

- [ ] **Paso 3: crear `searchStats.ts`** con las firmas y reglas del bloque Interfaces.

- [ ] **Paso 4: correr y ver que pasa**

Run: `pnpm vitest run src/lib/stats/searchStats.test.ts`
Expected: PASS (9 tests).

- [ ] **Paso 5: commit**

```bash
git add src/lib/stats/searchStats.ts src/lib/stats/searchStats.test.ts
git commit -m "feat(stats): resumir portales, embudo, motivos, empresas, roles y respuestas"
```

### Tarea A5: lectura de la base, server action y herramienta MCP

**Files:**
- Create: `src/lib/stats/searchStatsQuery.ts`
- Create: `src/actions/search-stats-actions.ts`
- Modify: `src/lib/agent/tools.ts`
- Test: `src/lib/agent/tools.test.ts`

**Interfaces:**
- Consumes: todo A4; `RUN_TRIGGERS` (A1).
- Produces (en `searchStatsQuery.ts`, `server-only`):

```ts
export interface RunSummary { startedAt: string; trigger: string; fetched: number; fresh: number; created: number; deferred: number; durationMs: number; errors: string[] }
export interface SearchStats {
    days: StatsPeriod;
    funnel: Funnel; sources: SourceRank[]; reasons: ReasonCount[]; companies: CompanyRank[]; roles: RoleRank[];
    runs: RunSummary[]; answers: AnswerStats;
    /** Texto para mostrar cuando todavía no hay búsquedas registradas; null si hay datos. */
    emptyReason: string | null;
}
export async function loadSearchStats(profileId: string, days: StatsPeriod, now?: Date): Promise<SearchStats>;
```

Consultas de `loadSearchStats` (todas en un `Promise.all`), con `since = now - days`:
- `ingestedOffer.findMany({ where: { profileId, firstSeenAt: { gte: since } }, select: { source, board, company, roleName, decision, reason, score } })`.
- `jobApplication.findMany({ where: { profileId, date: { gte: since } }, select: { source, status, company } })`.
- `searchRun.findMany({ where: { profileId }, orderBy: { startedAt: "desc" }, take: 14, select: { startedAt, trigger, fetched, fresh, created, deferred, durationMs, errors, bySource } })`.
- `applicationAnswer.findMany({ where: { application: { profileId, date: { gte: since } } }, select: { question, templateId, origin } })` (`origin` existe desde B3; hasta entonces no lo selecciones y pasá `origin: null`; cuando hagas B3, agregalo).
- `answerTemplate.findMany({ where: { profileId }, select: { id, question } })`.

`lastRunBySource` sale de `runs[0]?.bySource as Record<string, SourceStats>`. `emptyReason` es `"Todavía no hay búsquedas registradas. Se guardan desde ahora, con cada búsqueda del cron, de \"Buscar ahora\" o de Claude."` cuando `runs.length === 0`.

- `src/actions/search-stats-actions.ts`: `'use server'`; `export async function getSearchStats(days: StatsPeriod): Promise<SearchStats>` con el mismo `requireProfileId()` que `queue-actions.ts` (copialo; es la convención del repo).
- Herramienta MCP en `tools.ts`:

```ts
const getSearchStats = defineTool({
    name: "get_search_stats",
    description: "Qué rindió la búsqueda en los últimos días: ofertas por portal, embudo hasta entrevistas, motivos de descarte, empresas y roles que más publican, últimas búsquedas y cómo se respondieron los formularios. Para la revisión semanal.",
    input: z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30) }),
    run: (ctx: AgentContext, input) => loadSearchStats(ctx.profileId, input.days),
});
```
Agregala a `agentTools` y sumá a `SERVER_INSTRUCTIONS` la frase: `Para la revisión semanal usá get_search_stats.`

- [ ] **Paso 1: tests en `tools.test.ts`**

Mock arriba: `const stats = vi.hoisted(() => ({ loadSearchStats: vi.fn() })); vi.mock("@/lib/stats/searchStatsQuery", () => stats);`

```ts
    it("get_search_stats consulta el perfil del token con el período pedido", async () => {
        stats.loadSearchStats.mockResolvedValue({ days: 7, funnel: {}, sources: [] });

        const result = await callTool("get_search_stats", { days: 7 });

        expect(result.isError).toBe(false);
        expect(stats.loadSearchStats).toHaveBeenCalledWith("profile-1", 7);
    });

    it("get_search_stats usa 30 días por defecto y rechaza otros períodos", async () => {
        stats.loadSearchStats.mockResolvedValue({});
        await callTool("get_search_stats", {});
        expect(stats.loadSearchStats).toHaveBeenCalledWith("profile-1", 30);

        expect((await callTool("get_search_stats", { days: 15 })).isError).toBe(true);
    });
```

- [ ] **Paso 2: correr y ver que fallan**

Run: `pnpm vitest run src/lib/agent/tools.test.ts`
Expected: FAIL con `Unknown tool: get_search_stats`.

- [ ] **Paso 3: crear `searchStatsQuery.ts`, `search-stats-actions.ts` y la herramienta**

- [ ] **Paso 4: correr, tipos y lint**

Run: `pnpm vitest run src/lib/agent/tools.test.ts && pnpm exec tsc --noEmit && pnpm exec eslint src/lib src/actions`
Expected: todo en verde.

- [ ] **Paso 5: commit**

```bash
git add src/lib/stats/searchStatsQuery.ts src/actions/search-stats-actions.ts src/lib/agent/tools.ts src/lib/agent/tools.test.ts
git commit -m "feat(agent): leer las estadísticas de la búsqueda desde la app y desde Claude"
```

### Tarea A6: página "Portales y resultados"

**Files:**
- Create: `src/app/user/stats/page.tsx`
- Create: `src/components/stats/SearchStatsView.tsx`
- Modify: `src/components/Navbar.tsx`, `src/app/user/queue/page.tsx`, `README.md`

**Interfaces:**
- Consumes: `getSearchStats` (A5), `STATS_PERIODS`, `DEFAULT_PERIOD`, `StatsPeriod` (A4), `DECISION_LABELS` (A1), `Table`, `Badge`, `Button` de `src/components/ui`.
- Produces: `export function SearchStatsView({ stats }: { stats: SearchStats })` (server component, sin `"use client"`; el período se cambia con links `?days=7|30|90`).

Antes de escribir leé `03-layouts-and-pages.md` y `06-fetching-data.md` de los docs de Next (ver Restricciones globales).

Página `src/app/user/stats/page.tsx`:
- `export const metadata: Metadata = { title: "Portales y resultados" }`.
- `searchParams: Promise<{ days?: string }>`; `days` válido si `Number(days)` está en `STATS_PERIODS`, si no `DEFAULT_PERIOD`.
- Cabecera igual a la de `queue/page.tsx`: `h1` "Portales y resultados", párrafo "Qué trae cada portal, qué descartan los filtros y qué termina en entrevista. Se guarda con cada búsqueda; las pruebas de filtros no cuentan." y el link "← Volver a la cola".
- Tres `Button asChild variant={activo ? "secondary" : "outline"} size="sm"` con `Link href="/user/stats?days=N"` y texto "7 días", "30 días", "90 días".
- Si `stats.emptyReason`, un `<p>` con ese texto dentro de un borde punteado (como `EmptyState` en `StatsDashboard`) y nada más.

Secciones de `SearchStatsView`, en este orden y con estos títulos (`h2`):
1. **Embudo**: 7 celdas en fila (`grid` responsivo) con número grande y etiqueta: "Ofertas nuevas", "De tus puestos", "Pasan los filtros", "En cola", "Aprobadas", "Enviadas", "Entrevistas".
2. **Portales**: `Table` con columnas Portal, Ofertas, De tus puestos, Pasan, En cola, Enviadas, Entrevistas, Aprovechamiento. En Aprovechamiento una barra (div con `width: yield%`, color `bg-skill-have`) y el número; "—" si `yield` es null. Si `lastError`, debajo del nombre un `Badge variant="secondary"` con `Falló la última vez: {lastError}`.
3. **Por qué se descartan**: lista `label` + barra proporcional al máximo + `count`.
4. **Empresas que más publican**: `Table` con Empresa, Ofertas, Pasan y, si hay `board`, un `Badge variant="outline"` con el board y el texto ayuda "Podés seguirla en la cola → Empresas a seguir".
5. **Roles que publican los portales**: lista con `role`, `offers` y un `Badge` "lo seguís" cuando `desired`; si no, texto gris "no está en tus puestos".
6. **Últimas búsquedas**: `Table` con Fecha (formato `Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })`), Origen (`CRON` → "Cron", `MANUAL` → "Buscar ahora", `AGENT` → "Claude"), Llegaron, Nuevas, En cola, Para la próxima, Duración en segundos, Errores (unidos con " · ").
7. **Respuestas**: una línea "N respuestas en el período: X de plantilla, Y adaptadas, Z nuevas del usuario, W escritas por Claude, V sin dato" (omitir los que son 0); `Table` "Plantillas más usadas" (hasta 10, solo `used > 0`); lista "Preguntas que se repiten y no tienen plantilla" con `question` y `count`, y el link a `/user/templates` "Crear plantilla".

Links:
- `Navbar.tsx`: después de "Cola", `<Link href="/user/stats">Resultados</Link>` con las mismas clases.
- `queue/page.tsx`: en la línea de links, agregar `{" · "}` y `Portales y resultados` → `/user/stats`.
- `README.md`: después del punto "6. Tests", agregar "### 7. Estadísticas de la búsqueda" con tres líneas: qué guarda cada búsqueda (`SearchRun`, `IngestedOffer`), dónde se ve (`/user/stats`) y que las ofertas que no se ven en 90 días se borran.

- [ ] **Paso 1: escribir la página, el componente y los links**

- [ ] **Paso 2: tipos y lint**

Run: `pnpm exec tsc --noEmit && pnpm exec eslint src/app src/components`
Expected: sin errores.

- [ ] **Paso 3: verla funcionando**

La base todavía no tiene las tablas (la migración la corre el usuario), así que la página va a fallar al consultar. Verificá con la base de prueba si el usuario te la da; si no, verificá solo que `pnpm exec next build` compila la ruta `/user/stats` y seguí. Cualquier servidor que levantes (`preview_start`) lo cerrás vos (`preview_stop`) antes de terminar.

Run: `pnpm exec next build`
Expected: termina sin errores y lista `/user/stats` entre las rutas.

- [ ] **Paso 4: commit**

```bash
git add src/app/user/stats src/components/stats/SearchStatsView.tsx src/components/Navbar.tsx src/app/user/queue/page.tsx README.md
git commit -m "feat(stats): página Portales y resultados con embudo, ranking y motivos de descarte"
```

### Tarea A7: marcar entrevista o rechazo desde la cola

**Files:**
- Modify: `src/components/QueueBoard.tsx`

**Interfaces:**
- Consumes: `updateApplicationStatus` de `src/actions/application-actions.ts` (ya existe), `QueueData.submitted`.
- Produces: nada para otras tareas.

Cambios:
- `ACTIONS` suma:
  - `APPLIED: [{ status: 'INTERVIEW', label: 'Me llamaron a entrevista', icon: PhoneCall }, { status: 'REJECTED', label: 'Me rechazaron', icon: X, variant: 'ghost' }]`
  - `INTERVIEW: [{ status: 'REJECTED', label: 'Me rechazaron', icon: X, variant: 'ghost' }]`
  (`PhoneCall` viene de `lucide-react`.)
- `QueueCard` recibe `variant: 'pending' | 'submitted'` en lugar de deducir `isPending` de `onStatus`. El editor de carta solo en `pending`; en `submitted` se muestra `Badge` con el estado cuando es `INTERVIEW` ("Entrevista") o `REJECTED` ("Rechazada").
- `QueueBoard` guarda `submitted` en estado (`useState(initial.submitted)`); `changeSubmittedStatus` actualiza el ítem en su lugar (no lo saca de la lista). La pestaña muestra `submitted.length`.
- `QueueList` pasa `variant` a cada tarjeta.

- [ ] **Paso 1: implementar**

- [ ] **Paso 2: tipos y lint**

Run: `pnpm exec tsc --noEmit && pnpm exec eslint src/components/QueueBoard.tsx`
Expected: sin errores.

- [ ] **Paso 3: commit**

```bash
git add src/components/QueueBoard.tsx
git commit -m "feat(queue): marcar entrevista o rechazo en las enviadas por Claude"
```

---

# Parte B: respuestas y cartas más naturales

### Tarea B1: guía de redacción y detector de muletillas

**Files:**
- Create: `src/lib/applications/voice.ts`
- Test: `src/lib/applications/voice.test.ts`

**Interfaces:**
- Produces (puro, sin `server-only`):

```ts
/** Cómo escribir cartas y respuestas. Lo leen la IA gratuita (prompt de la carta) y Claude (get_candidate.writingGuide). */
export const WRITING_GUIDE: string;
export const AI_TELLS: ReadonlyArray<{ pattern: RegExp; label: string }>;
/** Etiquetas de las muletillas que aparecen en el texto, sin repetir, en el orden en que aparecen por primera vez. */
export function findAiTells(text: string): string[];
```

Texto exacto de `WRITING_GUIDE`:

```
Escribí como una persona que manda un mail, no como un comunicado ni como un CV.
- Primera persona, frases cortas, una idea por frase. En inglés usá contracciones (I'm, I've).
- Concreto: nombrá un trabajo o proyecto real con un detalle (qué hacía, con qué tecnología, para quién). Nada de "amplia experiencia" ni de listas de tecnologías: como mucho tres, y solo si la oferta las pide.
- Algo específico de la oferta o la empresa (su producto, su stack, el problema que describen), no "su innovadora empresa".
- Sin adjetivos sobre vos (apasionado, proactivo, detallista) y sin fórmulas de carta: ni "me dirijo a ustedes", ni "estimado", ni "I am writing to", ni "I'm thrilled", ni "leverage", ni "fast-paced", ni "I look forward to hearing from you".
- Sin viñetas ni títulos en un texto corto.
- Largo según el lugar: en un campo corto, una o dos frases; en un cuadro de texto, hasta 80 palabras; en una carta, entre 80 y 130.
- En el idioma del formulario o la oferta. Los datos (sueldo, fechas, visa, años, lugar) se copian de la plantilla sin cambiarlos.
- Cerrá con una frase corta y directa; no hace falta despedida formal.
```

`AI_TELLS`, en este orden (todas con bandera `i`):

| label | pattern |
|---|---|
| `me dirijo a ustedes` | `\bme dirijo a (ustedes\|usted\|vosotros)\b` |
| `estimado/a` | `\bestimad[oa]s?\b` |
| `por medio de la presente` | `\bpor (medio\|intermedio) de la presente\b` |
| `a quien corresponda` | `\ba quien corresponda\b\|\bto whom it may concern\b` |
| `sería un honor/placer` | `\bser[ií]a un (honor\|placer)\b` |
| `quedo a disposición` | `\bquedo a (su \|tu \|la )?disposici[oó]n\b` |
| `no dudes en contactarme` | `\bno dud(e\|es\|en) en (contactarme\|escribirme)\b` |
| `apasionado/a` | `\bapasionad[oa]s?\b` |
| `proactivo/a` | `\bproactiv[oa]s?\b` |
| `amplia experiencia` | `\bamplia experiencia\b` |
| `Dear Hiring Manager` | `\bdear (hiring\|recruiting) (manager\|team)\b` |
| `I am writing to` | `\bI(?:'m\| am) writing to\b` |
| `I am thrilled/excited` | `\bI(?:'m\| am) (thrilled\|excited\|eager\|delighted)\b` |
| `excited to` | `\bexcited to\b` |
| `passionate` | `\bpassionate\b` |
| `leverage` | `\bleverag(e\|es\|ed\|ing)\b` |
| `cutting-edge` | `\bcutting[- ]edge\b` |
| `fast-paced` | `\bfast[- ]paced\b` |
| `dynamic team` | `\bdynamic (team\|environment)\b` |
| `proven track record` | `\bproven track record\b` |
| `I would be a great fit` | `\b(I would\|I'd) be a (great\|perfect\|strong) fit\b` |
| `I look forward to hearing from you` | `\bI look forward to hearing from you\b` |
| `seamless` | `\bseamless(ly)?\b` |
| `robust` | `\brobust\b` |
| `synergy` | `\bsynerg(y\|ies\|istic)\b` |
| `delve` | `\bdelv(e\|ing)\b` |
| `in today's` | `\bin today'?s\b` |

- [ ] **Paso 1: escribir `voice.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { AI_TELLS, WRITING_GUIDE, findAiTells } from "./voice";

describe("findAiTells", () => {
    it("encuentra las muletillas en español e inglés sin importar mayúsculas", () => {
        expect(findAiTells("Me dirijo a ustedes porque soy una persona apasionada.")).toEqual(["me dirijo a ustedes", "apasionado/a"]);
        expect(findAiTells("I am thrilled to apply. I look forward to hearing from you!")).toEqual(["I am thrilled/excited", "I look forward to hearing from you"]);
    });

    it("devuelve cada muletilla una sola vez, en el orden en que aparecen", () => {
        expect(findAiTells("We leverage data. Robust and seamless. Leverage again.")).toEqual(["leverage", "robust", "seamless"]);
    });

    it("no marca nada en un texto normal", () => {
        expect(findAiTells("Hola equipo de Acme, vi el puesto de Full Stack. En KeyWords armé el pipeline de keywords con Node y Prisma.")).toEqual([]);
    });
});

describe("WRITING_GUIDE", () => {
    it("nombra las muletillas más comunes para que el modelo las evite", () => {
        expect(WRITING_GUIDE).toContain("me dirijo a ustedes");
        expect(WRITING_GUIDE).toContain("I look forward to hearing from you");
        expect(AI_TELLS.length).toBeGreaterThan(20);
    });
});
```

- [ ] **Paso 2: correr y ver que falla**

Run: `pnpm vitest run src/lib/applications/voice.test.ts`
Expected: FAIL, `./voice` no existe.

- [ ] **Paso 3: crear `voice.ts`**. Para el orden de aparición, buscá con `text.search(pattern)` cada patrón y ordená por índice.

- [ ] **Paso 4: correr y ver que pasa**

Run: `pnpm vitest run src/lib/applications/voice.test.ts`
Expected: PASS (4 tests).

- [ ] **Paso 5: commit**

```bash
git add src/lib/applications/voice.ts src/lib/applications/voice.test.ts
git commit -m "feat(cover-letter): guía de redacción y detector de muletillas de IA"
```

### Tarea B2: la carta usa la guía y se reintenta si suena a IA

**Files:**
- Modify: `src/lib/applications/prepare.ts`
- Test: `src/lib/applications/prepare.test.ts`
- Modify: `src/lib/applications/coverLetter.ts`
- Test: `src/lib/applications/coverLetter.test.ts` (crear)

**Interfaces:**
- Consumes: `WRITING_GUIDE`, `AI_TELLS`, `findAiTells` (B1); `postToMcp` de `src/lib/ia/client.ts`.
- Produces: `CoverLetterInput` suma `avoid?: string[]`. La firma de `generateCoverLetterForApplication` no cambia.

Cambios en `buildCoverLetterPrompt`:
- Sacá la viñeta `- Tono natural y directo, en primera persona. Nada de fórmulas solemnes...` (la guía la reemplaza). Las demás reglas quedan iguales.
- Después de `REGLAS:` y sus viñetas, agregá el bloque:

```
CÓMO ESCRIBIR:
${WRITING_GUIDE}
- No uses estas frases ni parecidas: ${AI_TELLS.map((tell) => tell.label).join(", ")}.
```
- Si `input.avoid?.length`, una viñeta más: `- La versión anterior usó: ${avoid.join(", ")}. Reescribila sin esas frases ni equivalentes.`

Cambios en `generateCoverLetterForApplication`, después de obtener el primer `text` limpio:
- `const tells = findAiTells(text)`. Si está vacío, se guarda como hoy.
- Si no: segundo `postToMcp(buildCoverLetterPrompt({ ...mismoInput, avoid: tells }))` dentro de su propio `try/catch`; `retry = cleanCoverLetter(raw, LIMITS.coverLetter)`. Se usa `retry` solo si no es null y `findAiTells(retry).length < tells.length`. Si el reintento falla o no mejora, se guarda `text`.

- [ ] **Paso 1: tests nuevos en `prepare.test.ts`** (dentro de `describe("buildCoverLetterPrompt")`; importá `WRITING_GUIDE` de `./voice`):

```ts
    it("incluye la guía de redacción y la lista de muletillas a evitar", () => {
        const prompt = buildCoverLetterPrompt(base);
        expect(prompt).toContain(WRITING_GUIDE);
        expect(prompt).toContain("No uses estas frases ni parecidas: me dirijo a ustedes, estimado/a,");
        expect(prompt).not.toContain("Tono natural y directo");
    });

    it("pide reescribir sin las muletillas de la versión anterior", () => {
        expect(buildCoverLetterPrompt({ ...base, avoid: ["leverage", "fast-paced"] })).toContain(
            "La versión anterior usó: leverage, fast-paced. Reescribila sin esas frases ni equivalentes."
        );
        expect(buildCoverLetterPrompt(base)).not.toContain("La versión anterior");
    });
```

Y en el test existente `recorta la descripción y el CV largos`, subí el límite de `14_000` a `16_000`: la guía y la lista suman unos 1.500 caracteres fijos.

- [ ] **Paso 2: escribir `coverLetter.test.ts`**

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
    jobApplication: { findFirst: vi.fn() },
    coverLetter: { count: vi.fn(), findFirst: vi.fn(), upsert: vi.fn() },
    cV: { findFirst: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ default: db }));
const postToMcp = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ia/client", () => ({ postToMcp }));

import { generateCoverLetterForApplication } from "./coverLetter";

const CLEAN = "Hola equipo de Acme,\n\n" + "En KeyWords armé el pipeline de keywords con Node y Prisma. ".repeat(4) + "\n\nSergio";
const WITH_TELLS = "Hola equipo de Acme,\n\n" + "I am thrilled to leverage my experience. ".repeat(6) + "\n\nSergio";

beforeEach(() => {
    vi.clearAllMocks();
    db.jobApplication.findFirst.mockResolvedValue({
        jobTitle: "Full Stack Developer", company: "Acme", jobDescription: "React y Node", coverLetter: null, cvVariant: null,
        profile: { user: { name: "Sergio" } },
    });
    db.coverLetter.count.mockResolvedValue(0);
    db.coverLetter.findFirst.mockResolvedValue(null);
    db.cV.findFirst.mockResolvedValue({ text: "Sergio. Node, React y Prisma en KeyWords." });
    db.coverLetter.upsert.mockResolvedValue({});
});

const savedText = () => db.coverLetter.upsert.mock.calls[0][0].create.text;

describe("generateCoverLetterForApplication", () => {
    it("guarda la carta al primer intento si no tiene muletillas", async () => {
        postToMcp.mockResolvedValue({ text: CLEAN, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result).toEqual({ ok: true, data: { text: CLEAN } });
        expect(postToMcp).toHaveBeenCalledTimes(1);
        expect(savedText()).toBe(CLEAN);
    });

    it("reintenta una vez pidiendo evitar las muletillas y guarda la versión limpia", async () => {
        postToMcp.mockResolvedValueOnce({ text: WITH_TELLS, providerId: "groq" }).mockResolvedValueOnce({ text: CLEAN, providerId: "gemini" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(postToMcp).toHaveBeenCalledTimes(2);
        expect(postToMcp.mock.calls[1][0]).toContain("La versión anterior usó: I am thrilled/excited, leverage.");
        expect(result).toEqual({ ok: true, data: { text: CLEAN } });
        expect(savedText()).toBe(CLEAN);
    });

    it("si el reintento no mejora, guarda la primera versión", async () => {
        postToMcp.mockResolvedValue({ text: WITH_TELLS, providerId: "groq" });

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result.ok).toBe(true);
        expect(savedText()).toBe(WITH_TELLS);
    });

    it("si el reintento falla, guarda la primera versión", async () => {
        postToMcp.mockResolvedValueOnce({ text: WITH_TELLS, providerId: "groq" }).mockRejectedValueOnce(new Error("timeout"));

        const result = await generateCoverLetterForApplication("profile-1", "app-1");

        expect(result.ok).toBe(true);
        expect(savedText()).toBe(WITH_TELLS);
    });
});
```

- [ ] **Paso 3: correr y ver que fallan**

Run: `pnpm vitest run src/lib/applications`
Expected: FAIL los 2 de `prepare.test.ts` y 2 de `coverLetter.test.ts` (los que esperan el reintento y el texto nuevo del prompt).

- [ ] **Paso 4: implementar en `prepare.ts` y `coverLetter.ts`**

- [ ] **Paso 5: correr y ver que pasan**

Run: `pnpm vitest run src/lib/applications && pnpm exec tsc --noEmit`
Expected: PASS todo.

- [ ] **Paso 6: commit**

```bash
git add src/lib/applications/prepare.ts src/lib/applications/prepare.test.ts src/lib/applications/coverLetter.ts src/lib/applications/coverLetter.test.ts
git commit -m "feat(cover-letter): escribir con la guía y reintentar si la carta suena a IA"
```

### Tarea B3: modo de las plantillas y origen de cada respuesta

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261021130000_answer_modes/migration.sql`
- Modify: `src/lib/validation.ts`
- Test: `src/lib/validation.test.ts`
- Modify: `src/lib/stats/searchStatsQuery.ts` (si A5 ya está hecho: seleccionar `origin` en `applicationAnswer.findMany`)

**Interfaces:**
- Produces (en `validation.ts`):

```ts
/** Cómo usa Claude una respuesta tipo: copiarla tal cual (datos) o reescribirla para la oferta (texto libre). */
export const ANSWER_MODES = ["VERBATIM", "ADAPT"] as const;
export type AnswerMode = typeof ANSWER_MODES[number];
/** De dónde salió una respuesta enviada: plantilla tal cual, plantilla adaptada, la dio el usuario en el chat, la escribió Claude desde el CV. */
export const ANSWER_ORIGINS = ["TEMPLATE", "ADAPTED", "NEW", "AGENT"] as const;
export type AnswerOrigin = typeof ANSWER_ORIGINS[number];
```
y `answerTemplateSchema` suma `mode: z.enum(ANSWER_MODES).default("VERBATIM")`.

Schema Prisma:
- `AnswerTemplate`: `mode String @default("VERBATIM") // VERBATIM se copia tal cual; ADAPT Claude la reescribe para la oferta. Valores en src/lib/validation.ts (ANSWER_MODES)`
- `ApplicationAnswer`: `origin String? // De dónde salió la respuesta; valores en src/lib/validation.ts (ANSWER_ORIGINS)`

Migración, escrita a mano:

```sql
-- Respuestas tipo: si se copian tal cual (datos) o Claude las adapta a cada oferta; y de dónde salió cada respuesta enviada.
-- Solo agrega columnas con valor por defecto u opcionales; no toca datos existentes.
ALTER TABLE "AnswerTemplate" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'VERBATIM';
ALTER TABLE "ApplicationAnswer" ADD COLUMN "origin" TEXT;
```

- [ ] **Paso 1: tests en `validation.test.ts`**

```ts
describe("answerTemplateSchema", () => {
    it("las plantillas se copian tal cual salvo que se pida adaptarlas", () => {
        expect(answerTemplateSchema.parse({ question: "Sueldo", answer: "2500 USD" }).mode).toBe("VERBATIM");
        expect(answerTemplateSchema.parse({ question: "¿Por qué acá?", answer: "...", mode: "ADAPT" }).mode).toBe("ADAPT");
        expect(answerTemplateSchema.safeParse({ question: "x", answer: "y", mode: "LIBRE" }).success).toBe(false);
    });
});
```

- [ ] **Paso 2: correr y ver que falla**

Run: `pnpm vitest run src/lib/validation.test.ts`
Expected: FAIL (`mode` no está en el schema).

- [ ] **Paso 3: cambiar `validation.ts`, `schema.prisma`, escribir la migración, `prisma generate`**

Run: `pnpm exec prisma generate && pnpm vitest run src/lib/validation.test.ts && pnpm exec tsc --noEmit`
Expected: todo en verde.

- [ ] **Paso 4: commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261021130000_answer_modes src/lib/validation.ts src/lib/validation.test.ts src/lib/stats/searchStatsQuery.ts
git commit -m "feat(templates): modo de cada respuesta tipo y origen de cada respuesta enviada"
```

### Tarea B4: herramientas MCP con modo, uso y guía

**Files:**
- Modify: `src/lib/agent/tools.ts`
- Test: `src/lib/agent/tools.test.ts`

**Interfaces:**
- Consumes: `ANSWER_MODES`, `ANSWER_ORIGINS` (B3), `WRITING_GUIDE` (B1).
- Produces (lo que ve Claude):
  - `get_candidate` devuelve además `writingGuide: string`.
  - `list_answer_templates` devuelve `templates: { id, question, answer, tags, language, mode, usedCount, lastAdapted: string | null }[]`.
    - `usedCount`: `applicationAnswer.groupBy({ by: ["templateId"], where: { templateId: { in: ids } }, _count: { _all: true } })`.
    - `lastAdapted`: `applicationAnswer.findMany({ where: { templateId: { in: ids }, origin: "ADAPTED" }, orderBy: { createdAt: "desc" }, distinct: ["templateId"], select: { templateId: true, answer: true } })`.
    - Descripción nueva: `Respuestas tipo del usuario a preguntas frecuentes de los formularios. mode VERBATIM: copiala tal cual (traducila si el formulario está en otro idioma). mode ADAPT: reescribila para la oferta siguiendo writingGuide de get_candidate, sin cambiar los datos; lastAdapted es la última versión adaptada que se envió, para ser coherente. usedCount dice cuántas veces se usó.`
  - `save_answer_template` acepta `mode: z.enum(ANSWER_MODES).optional()`; al crear, sin `mode` queda `VERBATIM`; al actualizar, si no viene no se toca.
  - `record_result.answers[]` acepta `origin: z.enum(ANSWER_ORIGINS).optional()`; se guarda en `ApplicationAnswer.origin` (null si no viene). Descripción: agregar `origin dice de dónde salió cada respuesta: TEMPLATE (plantilla tal cual), ADAPTED (plantilla reescrita), NEW (la dio el usuario en el chat), AGENT (la escribiste desde el CV).`
  - `SERVER_INSTRUCTIONS` suma la línea: `Respuestas: las plantillas con mode VERBATIM se copian tal cual; las ADAPT se reescriben para la oferta con el writingGuide de get_candidate. En record_result indicá el origin de cada respuesta.`

- [ ] **Paso 1: tests en `tools.test.ts`**

Agregá al mock `db`: `applicationAnswer.groupBy: vi.fn()`, `applicationAnswer.findMany: vi.fn()`. En `beforeEach`: `db.applicationAnswer.groupBy.mockResolvedValue([]); db.applicationAnswer.findMany.mockResolvedValue([]);`.

```ts
    it("list_answer_templates dice el modo, cuántas veces se usó y la última adaptación", async () => {
        db.answerTemplate.findMany.mockResolvedValue([{ id: "t1", question: "¿Por qué acá?", answer: "Me interesa...", tags: ["motivation"], language: null, mode: "ADAPT" }]);
        db.applicationAnswer.groupBy.mockResolvedValue([{ templateId: "t1", _count: { _all: 3 } }]);
        db.applicationAnswer.findMany.mockResolvedValue([{ templateId: "t1", answer: "Vi que trabajan con Next..." }]);

        const result = JSON.parse((await callTool("list_answer_templates", {})).text);

        expect(result.templates[0]).toMatchObject({ mode: "ADAPT", usedCount: 3, lastAdapted: "Vi que trabajan con Next..." });
    });

    it("save_answer_template guarda el modo y no lo toca al actualizar si no viene", async () => {
        db.answerTemplate.findFirst.mockResolvedValue(null);
        db.answerTemplate.count.mockResolvedValue(0);
        db.answerTemplate.create.mockResolvedValue({ id: "t2" });
        await callTool("save_answer_template", { question: "Un proyecto", answer: "KeyWords...", mode: "ADAPT" });
        expect(db.answerTemplate.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ mode: "ADAPT" }) }));

        db.answerTemplate.findFirst.mockResolvedValue({ id: "t2" });
        db.answerTemplate.update.mockResolvedValue({ id: "t2" });
        await callTool("save_answer_template", { question: "Un proyecto", answer: "KeyWords v2..." });
        expect(db.answerTemplate.update.mock.calls[0][0].data).not.toHaveProperty("mode");
    });

    it("record_result guarda de dónde salió cada respuesta", async () => {
        db.jobApplication.findFirst.mockResolvedValue({ id: "app-1", cvId: null });
        db.answerTemplate.findMany.mockResolvedValue([]);

        await callTool("record_result", {
            id: "app-1", status: "APPLIED",
            answers: [{ question: "Sueldo", answer: "2500 USD", origin: "TEMPLATE" }, { question: "GitHub", answer: "github.com/x" }],
        });

        expect(db.applicationAnswer.createMany.mock.calls[0][0].data.map((a: { origin: string | null }) => a.origin)).toEqual(["TEMPLATE", null]);
    });

    it("get_candidate entrega la guía de redacción", async () => {
        db.user.findUnique.mockResolvedValue({ name: "Sergio", email: "s@example.com" });
        db.cV.findFirst.mockResolvedValue(null);
        db.cV.findMany.mockResolvedValue([]);
        db.mediaAsset.findMany.mockResolvedValue([]);
        db.coverLetter.findMany.mockResolvedValue([]);

        const result = JSON.parse((await callTool("get_candidate", {})).text);

        expect(result.writingGuide).toBe(WRITING_GUIDE);
    });
```
(importá `WRITING_GUIDE` de `@/lib/applications/voice`).

- [ ] **Paso 2: correr y ver que fallan**

Run: `pnpm vitest run src/lib/agent/tools.test.ts`
Expected: FAIL los 4 nuevos.

- [ ] **Paso 3: implementar en `tools.ts`**

- [ ] **Paso 4: correr, tipos y lint**

Run: `pnpm vitest run src/lib/agent && pnpm exec tsc --noEmit && pnpm exec eslint src/lib/agent`
Expected: todo en verde.

- [ ] **Paso 5: commit**

```bash
git add src/lib/agent/tools.ts src/lib/agent/tools.test.ts
git commit -m "feat(agent): modo y uso de cada plantilla, origen de las respuestas y guía de redacción"
```

### Tarea B5: pantalla de plantillas con modo y uso

**Files:**
- Modify: `src/actions/template-actions.ts`
- Modify: `src/components/TemplatesManager.tsx`

**Interfaces:**
- Consumes: `answerTemplateSchema` con `mode` (B3).
- Produces: `AnswerTemplateItem` suma `mode: string; usedCount: number`. `saveAnswerTemplate(data)` acepta `mode?: string` y lo guarda (el schema pone `VERBATIM` si falta). `getTemplates` calcula `usedCount` con el mismo `groupBy` de B4.

Cambios en `TemplatesManager.tsx`:
- `emptyAnswer` suma `mode: 'VERBATIM'`.
- En el formulario, debajo de "Tu respuesta", una casilla: `<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={answerDraft.mode === 'ADAPT'} ... /> Claude la adapta a cada oferta (mismo contenido, redactada para ese puesto)</label>` y una ayuda `text-xs text-muted-foreground`: "Dejala sin marcar para datos como sueldo, visa o años: esos se copian tal cual."
- En la lista, junto a las etiquetas: `Badge variant="outline"` "se adapta a cada oferta" cuando `mode === 'ADAPT'`, y texto `text-xs text-muted-foreground` "usada N veces" cuando `usedCount > 0` (singular "usada 1 vez").
- `COMMON_QUESTIONS` suma `mode` a cada ítem (`'VERBATIM'` salvo "¿Por qué te interesa este puesto?" → `'ADAPT'`) y dos preguntas nuevas con `mode: 'ADAPT'`: `{ question: 'Contanos un proyecto del que estés orgulloso', tags: ['project'] }` y `{ question: 'Contanos sobre vos', tags: ['about'] }`. Al elegir una, el borrador toma su `mode`.
- Al editar, el borrador toma `mode` del ítem.

- [ ] **Paso 1: implementar**

- [ ] **Paso 2: tipos y lint**

Run: `pnpm exec tsc --noEmit && pnpm exec eslint src/actions/template-actions.ts src/components/TemplatesManager.tsx`
Expected: sin errores.

- [ ] **Paso 3: commit**

```bash
git add src/actions/template-actions.ts src/components/TemplatesManager.tsx
git commit -m "feat(templates): elegir si Claude adapta cada respuesta y ver cuánto se usa"
```

### Tarea B6: la skill /postular usa los modos y la guía

**Files:**
- Modify: `G:\KeyWords\KW-Claude-Plugin\plugins\keywords\skills\postular\SKILL.md`
- Copia: `C:\Users\Kyriokes\.claude\skills\postular\SKILL.md`

**Interfaces:**
- Consumes: `writingGuide`, `mode`, `lastAdapted`, `origin`, `get_search_stats` (A5, B4).

Cambios en `SKILL.md` (el resto queda igual):
- Flujo, punto 1 (Preparación): agregar al final: `Guardá también writingGuide de get_candidate: es la guía para todo lo que escribas.`
- Flujo, punto 4.4: reemplazar `Completá con form_input. Para cada pregunta buscá primero una plantilla. Adaptá la redacción y el idioma al formulario sin cambiar los datos (salario, fechas, visa, años).` por:

  ```
  Completá con `form_input`. Para cada pregunta buscá primero una plantilla y respetá su `mode`:
  - `VERBATIM`: copiala tal cual; solo traducila si el formulario está en otro idioma. Los datos (sueldo, fechas, visa, años, lugar) no se tocan.
  - `ADAPT`: reescribila para esta oferta siguiendo `writingGuide`, con los mismos hechos, nombrando algo concreto de la oferta. Mirá `lastAdapted` para no contradecir lo que ya se envió.
  - Sin plantilla: si es un dato, preguntale al usuario (o `NEEDS_USER`). Si es texto libre sobre vos o tu experiencia, escribilo desde el CV con `writingGuide` y marcalo como nuevo en el resumen.
  El largo lo marca el campo: una o dos frases en un campo corto, hasta 80 palabras en un cuadro de texto.
  ```
- Flujo, punto 4.10: después de `**todas** las preguntas con lo que se respondió (también las de plantilla),` agregar `cada una con su origin (TEMPLATE, ADAPTED, NEW o AGENT),`.
- Flujo, punto 4.11: reemplazar por `Si el usuario respondió una pregunta nueva, ofrecé guardarla con save_answer_template (tags como salary, visa, notice, experience) y elegí el mode: VERBATIM si es un dato, ADAPT si es texto libre.`
- Punto 5 (Cierre): agregar un ítem: `Si el usuario pide la revisión semanal, llamá a get_search_stats con days 7 y resumí: qué portales trajeron más de sus puestos, cuántas se enviaron, entrevistas, y qué motivo de descarte o pregunta sin plantilla se repite.`
- Sección nueva antes de "Notas por portal":

  ```
  ## Cómo escribir

  Todo lo que redactes (respuestas ADAPT, respuestas nuevas, cartas) sigue `writingGuide`. En resumen: como un mail de una persona, concreto, sin autoelogios ni fórmulas ("me dirijo a ustedes", "I'm thrilled", "leverage"), en el idioma del formulario, con el largo que pide el campo. Nunca inventes datos ni experiencia que no esté en el CV.
  ```

- [ ] **Paso 1: editar `SKILL.md` en el repo del plugin**

- [ ] **Paso 2: copiar a la skill instalada**

```bash
cp /g/KeyWords/KW-Claude-Plugin/plugins/keywords/skills/postular/SKILL.md ~/.claude/skills/postular/SKILL.md
```

- [ ] **Paso 3: commit en el repo del plugin**

```bash
git -C /g/KeyWords/KW-Claude-Plugin add plugins/keywords/skills/postular/SKILL.md
git -C /g/KeyWords/KW-Claude-Plugin commit -m "feat(postular): modos de respuesta, guía de redacción y origen de cada respuesta"
```

- [ ] **Paso 4: verificación real (con el usuario)**

Después del deploy de la Parte B, una sesión de `/postular` con 2 ofertas. Hay que ver: que una plantilla `ADAPT` salga reescrita y nombre algo de la oferta; que una `VERBATIM` se copie igual; que `record_result` lleve `origin` en cada respuesta (se ve en `/user/stats` → Respuestas); que la carta de una oferta aprobada después del deploy no tenga muletillas de la lista.

---

## Quién hace qué (orden de entrega)

Cada parte se despliega sola. El orden protege producción: primero las columnas en la base, después el código que las usa.

| Paso | Quién | Qué |
|---|---|---|
| 1 | Claude | Tareas A1 a A7 en la rama `feature/agent-postulaciones`, con `pnpm test`, `pnpm exec tsc --noEmit` y `pnpm exec eslint` en verde. Avisa que la migración A está lista. |
| 2 | **Vos** | En una terminal, dentro de `G:\KeyWords\V2`, corrés `pnpm exec prisma migrate deploy`. Pegás la salida en el chat. Tiene que decir que se aplicó `20261021120000_search_stats`. |
| 3 | Claude | Solo con esa salida, hace `git push`. Vercel despliega. La próxima búsqueda (cron de las 8, "Buscar ahora" o `search_now`) empieza a llenar `/user/stats`. |
| 4 | Claude | Tareas B1 a B6. Avisa que la migración B está lista. |
| 5 | **Vos** | De nuevo `pnpm exec prisma migrate deploy` y pegás la salida (`20261021130000_answer_modes`). |
| 6 | Claude | `git push`. Después, la verificación de B6 con vos. |
| 7 | **Vos** | En Plantillas, marcá "Claude la adapta a cada oferta" en las respuestas de texto libre ("¿Por qué te interesa este puesto?", el proyecto del que estás orgulloso, "contanos sobre vos"). |
| 8 | **Vos** | Cuando una empresa te llame o te rechace, marcalo en Cola → Enviadas por Claude. Sin eso el embudo y el ranking no saben qué portal termina en entrevista. |

Si `migrate deploy` falla con `P1001` (Neon no responde), esperá unos minutos y volvé a correrlo; no hay nada que arreglar en el código.

## Cómo verificar al final

- `pnpm test`, `pnpm exec tsc --noEmit` y `pnpm exec eslint`: en verde (es lo mismo que corre el CI).
- `/user/stats` después de dos o tres búsquedas: el embudo tiene números, el ranking lista los portales activos, los motivos agrupan sin números, aparecen empresas con board para seguir.
- En el chat: `get_search_stats` con `days: 7` devuelve lo mismo que la página.
- Cola → Enviadas por Claude: los botones de entrevista y rechazo cambian el estado y la página de resultados lo refleja.
- Una carta generada después del deploy no contiene ninguna etiqueta de `AI_TELLS` (podés pegarla en el chat y pedir que la revise con `findAiTells`).
- Plantillas: la casilla de adaptar se guarda y la lista muestra "se adapta a cada oferta" y "usada N veces".
