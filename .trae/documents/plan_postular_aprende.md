# Plan: KeyWords "postular aprende" — más ofertas, mejor alineadas, menos preguntas, con memoria

Escrito el 20/10/2026 para ejecutarlo en una sesión nueva. Al empezar, copiarlo a `G:\KeyWords\V2\.trae\documents\plan_postular_aprende.md` (ahí van los planes del proyecto).

## 1. Contexto

**Estado real al 20/10/2026** (producción `kwtools.vercel.app` = `main` = `feature/agent-postulaciones` @ `6c7c022`, 14 migraciones aplicadas):

| Dato (últimos 30 días, vía `get_search_stats` / `get_queue`) | Valor |
|---|---|
| Ofertas revisadas por la búsqueda | 1.881 (546 de sus puestos) |
| Aprobadas / enviadas / entrevistas | 81 / 25 / 0 |
| Cola hoy | READY 0 · APPROVED 42 (11 UNSUPPORTED: Bumeran, Computrabajo, Accenture, ADN; ~31 EXTERNAL_FORM con match 40–50 %) · NEEDS_USER 14 (6 Indeed, 3 EmpleosIT con CAPTCHA, 4 Remote OK, 1 JobLeads) · SKIPPED 31 |
| Descartes automáticos que más se repiten | "Solo para otro país" 278 · "Match bajo" 151 · "Liderazgo" 104 · "El título pide un stack que no tenés" 47 |
| Respuestas registradas | 182: 77 AGENT, 50 TEMPLATE, 26 ADAPTED, 11 NEW |

**Lo que falló en la primera tanda real** (`.trae/documents/experiencia_postular_2026-10-20.md`, verificado en el código):

1. De las aprobadas revisadas en detalle, 22 terminaron descartadas por motivos que estaban en la descripción: tecnología central que no está en el CV (Go, PHP, Python, Java, Elixir), aviso en otro idioma o que pide alemán/ruso, "talent pool", tareas para entrenar IA en el cuerpo, voluntariado, oferta cerrada, repetida en dos portales, Senior que no dice "Senior" en el título. `checkEligibility` (`src/lib/ingest/eligibility.ts`) no mira nada de eso: `AI_TASKS` y `UNPAID_TITLE` solo miran el título; la seniority sale solo del título.
2. El motivo del descarte se pierde: `review_offers` recibe `skip: string[]` y nada más (`src/lib/agent/tools.ts:413`); la web pone SKIPPED sin motivo; `record_result` pisa `notes` (línea 353) y borra el resumen del ingreso. `get_search_stats.reasons` solo cuenta descartes automáticos.
3. No hay dónde guardar las preferencias: el sueldo (2.500 USD / 3,5 M ARS), las tecnologías que no quiere y las empresas repetidas viven en la memoria de Claude, no en KeyWords.
4. `get_queue` ordena por score y las UNSUPPORTED ocupan los primeros lugares; no se puede filtrar por `applyMode`.
5. Las notas de las ofertas automáticas dicen solo "Remoto · match 50 %"; las cargadas a mano traían stack, años, modalidad y advertencias y con eso se decidía sin abrir la oferta.
6. Las cartas se generan al aprobar (`prepareCoverLetters`) aunque solo 4 de 16 formularios tenían campo para carta, y en los 4 el agente la reescribió.
7. `lastAdapted` se ensucia con opciones de desplegables ("Yes", "Other").
8. El historial (`/user/dashboard` → "Historial de Postulaciones", `src/components/ApplicationsTable.tsx`) no filtra por estado: solo tiene el buscador por título/keyword.
9. Himalayas no da el link del ATS por API (`applicationLink` es su propia página) y bloquea pedidos desde el servidor (403): el link directo lo sigue resolviendo el agente y lo guarda `record_result.formUrl`. No se toca.

**Decisiones ya tomadas con Sergio (20/10):**

- **Auto-aprobación:** las ofertas con match ≥ `autoApproveMinScore` (va a poner 60), sin advertencias y con formulario que Claude puede completar (`EXTERNAL_FORM`) entran directo en APPROVED. Cada envío sigue necesitando su "sí".
- **Aprendizaje:** al primer descarte por tecnología o empresa, KeyWords guarda la preferencia ("evitar PHP", "evitar Fueled"), lo avisa y la muestra en el panel para poder borrarla.
- **Fuentes locales:** Computrabajo entra en esta versión como fuente automática (ofertas `UNSUPPORTED`, las manda él en una tanda semanal). Buscojobs queda para después.

**Restricciones de trabajo:**

- Sergio está postulando en otra conversación con la versión actual: **nada va a `main` hasta que él lo diga**. Se trabaja en la rama nueva `feature/postular-aprende` (desde `feature/agent-postulaciones`). Un push de la rama solo genera un Preview en Vercel.
- Los cambios del MCP tienen que ser compatibles hacia atrás (`skip: string[]` sigue valiendo).
- La migración la corre él (`pnpm prisma migrate deploy`); Claude la deja escrita, solo con columnas nuevas opcionales o con default.
- Los PR los abre él en github.com; título y descripción quedan en `.trae/documents/pr_postular_aprende.md`.
- Next 16.3.8: leer `node_modules/next/dist/docs/` antes de tocar rutas o server actions. Tests con `pnpm test` (vitest), más `pnpm exec tsc --noEmit` y `pnpm exec eslint`.
- La skill vive en `G:\KeyWords\KW-Claude-Plugin\plugins\keywords\skills\postular\SKILL.md` y se copia a `C:\Users\Kyriokes\.claude\skills\postular\SKILL.md`.

## 2. Qué se construye

| Parte | Qué resuelve | Dónde |
|---|---|---|
| A. Historial con filtro por estado | pedido directo de Sergio | `ApplicationsTable.tsx` |
| B. Motivos de descarte y preferencias | que aprenda y registre preferencias | schema, `tools.ts`, `QueueBoard.tsx`, `JobSearchPanel.tsx`, stats |
| C. Filtros al ingresar | mejor alineadas, menos descartes tardíos | `eligibility.ts`, `run.ts`, `sources.ts` |
| D. Menos pasos por postulación | más rápido, menos preguntas | `tools.ts`, cartas a demanda |
| E. Computrabajo como fuente | más ofertas locales | `sources.ts` |
| F. Skill `/postular` v0.3.0 | usar todo lo anterior | KW-Claude-Plugin |

---

## 3. Parte A: historial filtrable por estado

Archivos: `src/components/ApplicationsTable.tsx`, `src/actions/application-actions.ts` (`toStoreApplication`), `src/store/applicationStore.ts`, nuevo `src/lib/applications/status.ts`.

1. **Etiquetas compartidas.** Crear `src/lib/applications/status.ts` (sin Prisma, importable desde el cliente) con `STATUS_LABELS: Record<ApplicationStatusValue, string>` (los textos de `STATUS_OPTIONS` actuales: Enviada, Entrevista, Guardada, Rechazada, En cola, Aprobada, Requiere acción, Descartada), `STATUS_OPTIONS` y `STATUS_COLOR_CLASS`. `ApplicationsTable` los importa de ahí; `QueueBoard.RESULT_BADGES` puede reutilizarlos.
2. **Columna filtrable.** En la columna de estado agregar `accessorKey: "status"` y `filterFn: "equals"` (hoy tiene solo `id: "status"` y por eso no se puede filtrar).
3. **Selector.** Al lado del buscador, un `<Select>` (`@/components/ui/select`) con `value="all"` → "Todos los estados" y una opción por estado con su cantidad, calculada con `useMemo` sobre `applications`: "Enviada (25)". El valor se recuerda con `usePersistentState("keywords:historial:estado", "all", isStatusFilter)` (`src/lib/usePersistentState.ts`); `isStatusFilter` acepta `"all"` o un `ApplicationStatusValue`.
4. **Filtro controlado.** Reemplazar el estado `columnFilters` por `useMemo(() => filter === "all" ? [] : [{ id: "status", value: filter }], [filter])` y quitar `onColumnFiltersChange`. TanStack resetea la página solo (`autoResetPageIndex`).
5. **Fila vacía:** "No hay postulaciones con ese estado." cuando el filtro no es "all".
6. **Detalle.** `toStoreApplication` devuelve además `source`, `notes`, `score` y, después de la parte B, `skipReason`/`skipDetail` (campos opcionales en `JobApplication` del store). El modal "Ver detalle" muestra las notas y, si está descartada, "Descartada: Tecnología que no tenés (Go)".

Sin tests automáticos (los componentes no se testean en este repo): verificación manual en `/user/dashboard`.

---

## 4. Parte B: motivos de descarte y preferencias

### B1. Base de datos (una migración, `prisma/migrations/20261022120000_skip_reasons_and_preferences/migration.sql`)

Solo columnas opcionales o con default y una tabla nueva. Mismo estilo que `20261021130000_answer_modes/migration.sql`.

```prisma
model JobApplication {
  // ...
  skipReason String? // Por qué se descartó; valores en src/lib/applications/skipReasons.ts (SKIP_REASONS)
  skipDetail String? // Qué lo motivó: la tecnología, la empresa o la frase ("Go", "alemán")
}

model JobSearchSettings {
  // ...
  autoApproveMinScore   Int? // Match desde el que una oferta sin advertencias y con formulario externo entra aprobada; null = nunca
  minSalaryUsdMonthly   Int? // Sueldo mínimo en USD por mes: una oferta que publica menos se descarta
  minSalaryArsMonthly   Int? // Sueldo mínimo en ARS por mes para ofertas locales (lo usa el agente, no el filtro)
  maxPerCompanyPerMonth Int  @default(2) // Postulaciones a la misma empresa en 30 días
}

// Lo que KeyWords sabe que el usuario no quiere: lo cargó él o lo aprendió de un descarte
model SearchPreference {
  id        String   @id @default(cuid())
  kind      String   // AVOID_TECH | AVOID_COMPANY | AVOID_PHRASE (src/lib/preferences/kinds.ts)
  value     String   // Como se muestra: "PHP", "Fueled", "talent pool"
  valueKey  String   // value en minúsculas y sin acentos, para no repetir
  origin    String   @default("USER") // USER o LEARNED
  note      String?  // "Descartaste Draftboard (Backend Engineer NestJS/Go) el 20/10/2026"
  createdAt DateTime @default(now())

  profileId String
  profile   Profile @relation(fields: [profileId], references: [id], onDelete: Cascade)

  @@unique([profileId, kind, valueKey])
  @@index([profileId])
}
```

`Profile` suma la relación `searchPreferences SearchPreference[]`. Después del schema: `pnpm exec prisma generate` (no toca la base). `pnpm exec prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --script` sirve para generar el SQL sin conectarse.

### B2. Constantes (sin Prisma, importables desde el cliente)

- `src/lib/applications/skipReasons.ts`: `SKIP_REASONS = ["TECH","LANGUAGE","LOCATION","NOT_A_JOB","CLOSED","DUPLICATE","SENIORITY","SALARY","COMPANY","OTHER"] as const`, `SkipReason`, `SKIP_REASON_LABELS` (Tecnología que no tenés · Pide otro idioma · Ubicación o modalidad · No es una vacante real · Oferta cerrada · Repetida · Nivel o años pedidos · Sueldo bajo · Empresa que no te interesa · Otro motivo), `isSkipReason`.
- `src/lib/preferences/kinds.ts`: `PREFERENCE_KINDS = ["AVOID_TECH","AVOID_COMPANY","AVOID_PHRASE"] as const`, `PREFERENCE_KIND_LABELS` (Tecnología a evitar · Empresa a evitar · Frase que descarta), `LEARNED_FROM: Partial<Record<SkipReason, PreferenceKind>> = { TECH: "AVOID_TECH", COMPANY: "AVOID_COMPANY" }`, `normalizePreferenceKey(value)` (minúsculas, NFD sin acentos, espacios colapsados).
- `src/lib/validation.ts`: `LIMITS.preferences = 200`, `LIMITS.preferenceValue = 80`, `LIMITS.skipDetail = 200`; `preferenceSchema` (`kind` enum, `value` 1..80, `note?`); `searchRulesSchema` (los 4 campos nuevos, todos opcionales, `autoApproveMinScore` 0..100 o null, sueldos ≥ 0 o null, `maxPerCompanyPerMonth` 1..10). Extender `jobSearchSettingsSchema` con los 4 campos.

### B3. Servidor

- `src/lib/preferences/preferences.ts` (`server-only`): `listPreferences(profileId)`, `savePreference(profileId, { kind, value, origin, note })` → upsert por `[profileId, kind, valueKey]`, devuelve `{ id, created }` y respeta `LIMITS.preferences`; `deletePreference(profileId, id)`; `loadPreferenceRules(profileId): Promise<PreferenceRules>` con `{ avoidTechNames: string[], avoidTechKeywordIds: Set<string>, avoidCompanyKeys: Set<string>, avoidPhrases: string[] }`. Los ids de keywords salen de `resolveTerms(names)` (`src/lib/keywords/dictionary.ts`), así "PHP" matchea el alias del diccionario.
- `src/lib/applications/notes.ts`: `appendNote(existing: string | null, line: string): string` (une con `\n`, corta en `LIMITS.notes`). **`record_result` pasa a agregar, no a pisar**: el resumen del ingreso queda en la primera línea y debajo "Enviada por Ashby el …".
- `src/lib/applications/skip.ts` (`server-only`):

  ```ts
  export interface SkipInput { id: string; reason?: SkipReason; detail?: string }
  export async function skipApplications(profileId: string, items: SkipInput[], allowedStatuses: string[])
      : Promise<{ skipped: string[]; learned: { kind: PreferenceKind; value: string }[] }>
  ```

  Por cada oferta del perfil en un estado permitido: `status = "SKIPPED"`, `skipReason`, `skipDetail`, `notes = appendNote(notes, "Descartada: <label> (<detail>)")`. Si `LEARNED_FROM[reason]` existe: TECH → `savePreference(AVOID_TECH, detail resuelto por el diccionario o tal cual)`; COMPANY → `AVOID_COMPANY` con `detail ?? application.company`. Solo las preferencias **nuevas** vuelven en `learned`, con `note` "Descartaste <empresa> (<título>) el <fecha>".
- `src/lib/ingest/settings.ts` (`server-only`): mover acá `DEFAULTS` de `job-search-actions.ts` y agregar `loadSearchSettings(profileId)` que devuelve settings completos con defaults (lo usan el panel, el cron, `runSavedSearch` y `set_search_rules`).

### B4. MCP (`src/lib/agent/tools.ts`)

| Herramienta | Cambio |
|---|---|
| `review_offers` | `skip: z.array(z.union([z.string(), z.object({ id, reason?: z.enum(SKIP_REASONS), detail?: z.string().max(LIMITS.skipDetail) })]))`. Los descartes van por `skipApplications`. Respuesta suma `learned`. Descripción: "Si el usuario dice por qué descarta ('es PHP', 'piden alemán', 'no quiero Fueled'), mandá reason y detail". Ya no dispara cartas (parte D). |
| `record_result` | Suma `reason?` y `detail?` (solo con `status: "SKIPPED"`); `notes` se agrega con `appendNote`. Con SKIPPED pasa por `skipApplications` para aprender igual. |
| `get_queue` | Nuevo `applyMode: z.enum(APPLY_MODES).optional()` que filtra. Devuelve también `skipReason` no; sí `warnings` no hace falta: están en `notes`. |
| `list_answer_templates` | `lastAdapted` ignora respuestas cortas: `isAdaptedText(answer)` (≥ 4 palabras y ≥ 25 caracteres) en `src/lib/applications/answers.ts`, con test. Traer las últimas 200 ADAPTED y elegir la primera válida por plantilla. |
| `add_offer` | El servidor decide `applyMode`: `applyModeForUrl(applyUrl ?? link)`; si da `UNSUPPORTED` se fuerza aunque el agente mande otra cosa; si no, vale lo que vino o `EXTERNAL_FORM`. Así Indeed/LinkedIn/EmpleosIT/JobLeads no vuelven a entrar como formularios. |
| `get_candidate` | Suma `serverVersion` (de `SERVER_INFO.version`, que pasa a `"0.2.0"` en `src/app/api/mcp/route.ts`). |
| **nueva** `get_preferences` | `{ rules: { workModes, seniorityPolicy, minScore, minRelocationSalaryUsd, autoApproveMinScore, minSalaryUsdMonthly, minSalaryArsMonthly, maxPerCompanyPerMonth }, preferences: [{ id, kind, value, origin, note, createdAt }] }`. |
| **nueva** `save_preference` | `{ kind, value, note? }` → `savePreference(..., origin: "USER")`. |
| **nueva** `delete_preference` | `{ id }`. |
| **nueva** `set_search_rules` | `searchRulesSchema` parcial → upsert de `JobSearchSettings` (con `loadSearchSettings` para crear si no existe). Descripción: "Confirmá el valor con el usuario antes de guardarlo". |
| **nueva** `prepare_cover_letter` | `{ id }` → `generateCoverLetterForApplication(profileId, id)`; devuelve `{ text, generated }` (si ya había carta la devuelve sin regenerar). Errores (`LIMIT_REACHED`, sin CV) como `ToolError`. |

`SERVER_INSTRUCTIONS` se reescribe: `get_candidate`, `list_answer_templates` y `get_preferences` una vez por sesión; `search_now`; `get_queue` READY → el usuario elige → `review_offers` con motivos; `get_queue` APPROVED con `applyMode: "EXTERNAL_FORM"`; `prepare_cover_letter` solo si el formulario tiene campo de carta; `record_result` con `origin`; preferencias que el usuario diga en el chat → `save_preference` / `set_search_rules`.

`applyMode.ts`: sumar a `MANUAL_DOMAINS` `empleosit.com.ar`, `jobleads.com`, `appcast.io`, `remoteok.com`.

Tests (`tools.test.ts`, mismo estilo con `db` mockeado; mockear `@/lib/applications/skip` y `@/lib/preferences/preferences`): `review_offers` con objetos llama `skipApplications` con los motivos y devuelve `learned`; sigue aceptando `string[]`; `get_queue` con `applyMode` lo pone en el `where`; `add_offer` con `applyUrl` de indeed.com guarda `UNSUPPORTED` aunque venga `EXTERNAL_FORM`; `lastAdapted` saltea "Yes"; `prepare_cover_letter` llama al generador; `set_search_rules` rechaza `autoApproveMinScore: 150`; el `tools/list` publica las 5 herramientas nuevas. Tests puros para `appendNote`, `isAdaptedText`, `normalizePreferenceKey`.

### B5. Web

- `src/actions/queue-actions.ts`: `skipApplication(id, reason?, detail?)` → `skipApplications(profileId, [{ id, reason, detail }], QUEUE_STATUSES)`; devuelve `learned`.
- `QueueBoard.tsx`: el botón "Descartar" abre un bloque inline en la tarjeta: `<Select>` de motivos (`SKIP_REASON_LABELS`), `<Input>` "Detalle (Go, alemán, nombre de la empresa…)" y botones Descartar / Cancelar. Al confirmar: toast "Descartada" y, si hay `learned`, toast "KeyWords aprendió: no traer más ofertas de PHP". Se puede descartar sin motivo (OTHER).
- `src/actions/preference-actions.ts`: `addPreference(kind, value)`, `removePreference(id)`; `getJobSearchSettings` devuelve además `preferences` y los 4 campos nuevos.
- `JobSearchPanel.tsx`:
  - Campos nuevos: "Aprobar solas desde match (%)" (vacío = nunca), "Sueldo mínimo (USD por mes); se descartan las que publican menos", "Sueldo mínimo en pesos (ARS por mes), para ofertas locales", "Postulaciones por empresa en 30 días".
  - Sección "Lo que KeyWords aprendió": badges `kind · value` con ✕ (`removePreference`) y una línea para agregar (`Select` kind + `Input` value + "Agregar"). Las LEARNED muestran su `note` como `title`.
  - El texto de `BulkApprove` y de `CoverLetterEditor` deja de prometer cartas en segundo plano (parte D).
- Estadísticas (`src/lib/stats/searchStatsQuery.ts`, `searchStats.ts`, `src/components/stats/SearchStatsView.tsx`): `applications` trae `skipReason`, `skipDetail`; nueva `summarizeUserSkips(rows): { label, count, details: string[] }[]` (agrupa por `SKIP_REASON_LABELS`, con los 3 detalles más repetidos: "Tecnología que no tenés: Go ×3, PHP ×2"); `SearchStats.userReasons`; en la vista, debajo de "Por qué se descartan" una lista "Por qué descartaste vos". `get_search_stats` lo devuelve solo. Test en `searchStats.test.ts`.

---

## 5. Parte C: filtros al ingresar

### C1. `src/lib/ingest/eligibility.ts` (funciones puras, tests en `eligibility.test.ts` con los casos reales de abajo)

Cambios de tipos:

- `OfferForEligibility` suma `seniorityHint?: Seniority | null` (lo que dice el portal: Himalayas manda `seniority: ["Senior"]`), `salaryMaxUsdMonthly?: number | null`.
- `EligibilityRules` suma `minSalaryUsdMonthly: number | null`, `avoidPhrases: string[]`.
- `Eligibility` suma `warnings: string[]` (no bloquean, van a las notas y frenan la auto-aprobación), `seniority: Seniority | null` (la que se usó), `language: "es" | "en" | "other"`.

Nuevas funciones y reglas:

1. **`inferSeniority(title, description): Seniority | null`.** Título: `Engineer II`/`2` → SEMI_SENIOR; `III`, `IV`, `V`, `3`–`5`, `L4`–`L7`, `E4`–`E7` → SENIOR. Si no, primeros 600 caracteres normalizados de la descripción: "senior" sin "junior/ssr/mid/entry" al lado → SENIOR; "junior", "entry level", "recién graduado", "trainee", "sin experiencia" → JUNIOR. `checkEligibility` usa `offer.seniority ?? offer.seniorityHint ?? inferSeniority(...)` en todas las reglas de nivel (incluido `SENIOR_MIN_SCORE`).
2. **Idioma del aviso.** En `src/lib/applications/language.ts` agregar `detectAdLanguage(text): LetterLanguage | "other"` sin cambiar `detectLanguage` (lo usan las cartas): "other" si hay ≥ 20 caracteres de alfabeto griego, cirílico, árabe, hebreo o CJK; o si en un texto de ≥ 60 palabras las palabras funcionales es+en son menos del 1,5 % y hay más de alemán ("und der die nicht wir sie mit"), portugués ("você não com para uma são"), francés ("les des pour nous vous avec") o italiano ("che per con una della sono"). Bloqueo "Aviso en otro idioma".
3. **Idioma requerido.** `REQUIRED_LANGUAGE`: nombre de idioma (german/deutsch, french, italian, portuguese, russian, dutch, polish, greek, japanese, chinese/mandarin, arabic, hebrew, turkish; y alemán, francés, italiano, portugués, ruso, chino, japonés) a ≤ 25 caracteres de una palabra de exigencia (fluent, native, proficient, advanced, business, professional, required, mandatory, must, speaker, speaking, C1, C2, B2, fluido, avanzado, excluyente, indispensable, nativo). "nice to have / plus / valorado" no bloquea. Bloqueo "Pide alemán" (etiqueta en castellano por idioma).
4. **No es una vacante.** `NOT_A_JOB` en título o cuerpo: talent pool, talent community, always recruiting, evergreen role/posting, future opportunities, pipeline role, general/open/spontaneous application, banco/base/pool de talento, comunidad de talento, candidatura espontánea → "No es una vacante concreta".
5. **Tareas de IA y voluntariado en el cuerpo.** `AI_TASKS_BODY` (paid per task, per-task, train(ing) AI/LLM models, AI interview/screening, RLHF, data annotation/labeling, coding tasks for AI) → "Tareas para entrenar IA"; `VOLUNTEER_BODY` (volunteer position/role/opportunity/basis, this is a volunteer, unpaid volunteer, voluntariado, puesto/trabajo voluntario) → "Sin sueldo".
6. **Región en el título.** Si el título no nombra un lugar de `ALLOWED_PLACES` y sí uno de `TITLE_REGION` (europe, european, emea, eu, uk, united kingdom, us only, usa only, united states, canada, india, apac, asia, australia, germany, poland, portugal, spain, españa, mexico, brazil/brasil, colombia, chile, perú) → "Solo para <palabra tal como está en el título>". Era el pendiente de la fase 2 del plan anterior.
7. **Sueldo publicado.** Con `rules.minSalaryUsdMonthly` y `(salaryMaxUsdMonthly ?? salaryUsdMonthly) < mínimo` → "Sueldo publicado por debajo de tu mínimo (X USD/mes)". Para eso `monthlyUsd` se complementa con `monthlyUsdRange(min, max, currency, period): { min?, max? }` y los parsers llenan `salaryMaxUsdMonthly` (Get on Board publica en USD por mes; Himalayas/Jobicy anual).
8. **Frases a evitar.** `rules.avoidPhrases` normalizadas, si aparecen en título o cuerpo → "Evitás: <frase>".
9. **Advertencias** (`warnings`): "Senior" cuando el nivel es Senior y pasó por match alto; "pide mudanza" cuando se aceptó por sueldo; "horario de EE.UU."; "menciona viajes" (`travel|viajar|viajes` a ≤ 30 caracteres de required/monthly/quarterly/mensual/trimestral/%); "modalidad sin indicar" cuando `workMode` es null.
10. **`summary`** suma el idioma solo si es "other" (ya bloquea), y las advertencias no: van aparte en las notas (ver C2).

Casos reales para los tests (de la tanda del 20/10): Marketup Media (aviso en griego), Parqet ("fluent German"), Draftboard ("Russian-speaking"), Espeo ×2 (Talent Pool), Xperteez ×2 (frontend normal en el título, "paid per task" y "AI interview" en el cuerpo), SIL International ("volunteer" solo en el cuerpo), NeueHealth "Software Engineer 4" (Senior por título), Zarego (Senior por descripción, match 53 → bloquea por `SENIOR_MIN_SCORE`), Dev Technology Group ("Always Recruiting"), Terac ("Coding Tasks for AI Evaluation"), Puntorojo/JobLeads (sueldo por debajo), Kalepa "Backend Engineer (Europe)". Y casos que **no** deben bloquear: "Portuguese is a plus", "paid and unpaid leave", "25 years in the market", título "Full Stack Developer - LATAM".

### C2. `src/lib/ingest/run.ts`

1. **Reglas y preferencias.** `SearchSettingsInput` suma `autoApproveMinScore`, `minSalaryUsdMonthly`, `maxPerCompanyPerMonth`; `toRules` pasa `minSalaryUsdMonthly`; se carga `loadPreferenceRules(profileId)` una vez y `avoidPhrases` va a las reglas. El `select` del cron (`src/app/api/cron/job-search/route.ts`) y `runSavedSearch` traen los campos nuevos.
2. **Empresa a evitar y tope por empresa.** Antes de los filtros caros: `avoidCompanyKeys.has(normalize(job.company))` → REJECTED "Evitás <empresa>". Tope: cargar al inicio las postulaciones de los últimos 30 días con `status in [APPROVED, NEEDS_USER, APPLIED, INTERVIEW]` agrupadas por empresa normalizada, sumar las creadas en esta corrida; si ≥ `maxPerCompanyPerMonth` → REJECTED "Ya tenés N postulaciones a <empresa> este mes".
3. **Stack de los requisitos** (`src/lib/ingest/stack.ts`, puro, con tests): `requirementsSection(description): string` devuelve los 1.500 caracteres que siguen a "requirements|requisitos|must have|what you'll need|qualifications|what we're looking for|perfil buscado" (o vacío). En `run.ts`: `reqStack = detectKeywords(sección).filter(categoría en STACK_CATEGORIES)`; si hay ≥ 2 y **ninguna** está en el CV → REJECTED "Los requisitos piden X, Y". Además, si el título o `reqStack` incluye un id de `avoidTechKeywordIds` → REJECTED "Evitás <tecnología>". La regla actual del título se mantiene.
4. **Repetidas entre portales.** Al inicio, cargar las postulaciones de los últimos 45 días con empresa (`id, source, status, applyUrl, company, jobTitle`) y armar la clave `normalize(company) + "|" + core` donde `core` es el que devuelve `classifyJobTitle` (título sin nivel ni ruido). Si la oferta nueva coincide: decisión `IN_ACCOUNT` con `reason: "Repetida: ya está desde <source>"`. Si la existente está READY/APPROVED con `applyUrl` null y la nueva viene de un ATS (`ATS_SOURCES`) con `applyUrl` → actualizar `applyUrl` de la existente y `appendNote("Formulario directo encontrado en <ATS>")`; contar `result.enriched`.
5. **Ofertas cerradas.** Después de traer los boards: para cada `greenhouse:x`/`lever:x`/`ashby:x`/`workable:x` que respondió sin error, las postulaciones READY/APPROVED del perfil cuyo `externalId` empieza con `${source}:${board}:` y no está entre lo traído → `skipApplications(..., [{ id, reason: "CLOSED", detail: "Ya no está publicada en <ATS>" }], ["READY","APPROVED"])`. `result.closed` y en el resumen "N cerradas".
6. **Notas útiles.** `notes = [eligibility.summary, publicadaHace, "match N%", falta, ...eligibility.warnings].filter(Boolean).join(" · ")` donde `falta` = "falta: Go, Kafka, Redis" (hasta 3 keywords de stack de la oferta que no están en el CV, por frecuencia) y `publicadaHace` sale de `job.publishedAt` ("publicada hoy", "publicada hace 3 días"). `IngestedJob` suma `publishedAt?: string` (ISO) y los parsers lo llenan cuando el portal lo da: Remotive `publication_date`, Himalayas `pubDate` (segundos unix), Jobicy `pubDate`, Get on Board `published_at` (unix), Greenhouse `updated_at`/`first_published`, Lever `createdAt` (ms), Ashby `publishedAt`, Workable `published`, SmartRecruiters `releasedDate`. **Verificar cada nombre contra una respuesta real**; si no viene, queda `undefined`.
7. **Seniority del portal.** `IngestedJob.seniorityHint?: Seniority | null`; el parser de Himalayas mapea su array (`Entry-level`→JUNIOR, `Mid-level`→SEMI_SENIOR, `Senior`→SENIOR, `Lead`/`Manager`/`Director`→LEAD). `run.ts` pasa `seniorityHint` y guarda en la postulación la seniority que devolvió `checkEligibility` (`createApplicationSchema` suma `seniority: z.enum(SENIORITY_LEVELS).optional()`, usada cuando el clasificador no la detectó).
8. **Auto-aprobación.** `const autoApprove = settings.autoApproveMinScore !== null && score >= settings.autoApproveMinScore && applyMode === "EXTERNAL_FORM" && eligibility.warnings.length === 0`. Se crea con `status: autoApprove ? "APPROVED" : "READY"`; `result.autoApproved++`; resumen "12 nuevas en la cola (5 aprobadas solas)". Sin carta en segundo plano (parte D).
9. **Tests (`run.test.ts`):** repetida entre Himalayas y Greenhouse enriquece `applyUrl`; tope por empresa; empresa evitada; requisitos sin ninguna tecnología del CV; auto-aprobación solo sin advertencias; oferta de un board que ya no aparece pasa a SKIPPED/CLOSED; las notas incluyen "falta:" y la fecha.

---

## 6. Parte D: menos pasos por postulación

1. **Cartas a demanda.** Quitar `after(prepareCoverLetters)` de `review_offers`, de `approveQueueByScore` (`queue-actions.ts`) y `prepareInBackground` de `updateApplicationStatus`/`createApplication` (`application-actions.ts`). Borrar `coverLetterBatch.ts` y su test si quedan sin uso. La carta se genera con `prepare_cover_letter` (MCP) o con "Generar con IA" en la web. Textos: `CoverLetterEditor` → "Claude la genera solo si el formulario tiene campo de carta; también podés generarla ahora"; toast de `BulkApprove` → "Aprobaste N".
2. **`get_queue` con `applyMode`** (B4) para que la tanda de Claude no traiga UNSUPPORTED.
3. **`add_offer` decide el `applyMode`** (B4): Indeed/LinkedIn/EmpleosIT/JobLeads no vuelven a quedar como formularios de Claude.
4. **`lastAdapted` limpio** (B4).
5. **Datos que faltan en las plantillas** (sin código, por MCP con el ok de Sergio, en una sesión de `/postular`): teléfono como `+54 9 11 3504 0982` con nota sobre selectores de país; "Sueldo anual: USD 30.000" y la regla para rangos; nacionalidad (Argentine); "¿Sos empleado o contractor?"; "¿Disponible para empezar ya?" (No, preaviso de 15 a 30 días). La estadística `repeatedWithoutTemplate` deja afuera los campos básicos (email, name, first/last name, resume/CV, phone): no son plantillas.

---

## 7. Parte E: Computrabajo como fuente

Verificado el 20/10 (memoria `job-portals-review-2026-10-20`): `https://ar.computrabajo.com/trabajo-de-<slug>` es HTML server-side con `<article class="box_offer">`; responde a `curl` con User-Agent de navegador. Las ofertas se postulan con la cuenta de Sergio → `UNSUPPORTED` (`computrabajo.com` ya está en `MANUAL_DOMAINS`).

1. **`sources.ts`:** `"computrabajo"` en `AGGREGATOR_SOURCES` y en `SEARCH_BY_TERM_SOURCES`; `SOURCE_LABELS.computrabajo = "Computrabajo (Argentina)"`. El panel lo muestra solo (itera `AGGREGATOR_SOURCES`); `DEFAULTS.sources` no cambia: Sergio lo marca.
2. **Términos:** `COMPUTRABAJO_SLUGS: Record<string, string[]>` por nombre de rol: Full Stack Developer → `desarrollador-full-stack`; Frontend Developer → `desarrollador-frontend`; Backend Developer → `desarrollador-backend`; Software Developer → `desarrollador-de-software`, `programador`; Web Developer → `desarrollador-web`; AI/ML Engineer → `desarrollador-ia`; otro rol → slug del nombre. Una página por slug (20 avisos); `?p=2` solo si el fixture confirma el parámetro.
3. **`parseComputrabajoList(html)`** (regex sobre cada `<article class="box_offer">`, como el `parse2.js` de la revisión): título y link en `a.js-o-link.fc_base`; empresa en `a.fc_base.t_ellipsis` o `p.dIB.fs16.fc_base.mt5`; lugar en `p.fs16.fc_base.mt5`; etiquetas en `div.fs13.mt15` ("Remoto", "Presencial y remoto", "Presencial", tipo de contrato); fecha en `p.fs13.fc_aux.mt15` ("Hoy", "Ayer", "Hace 3 días", "Actualizada hace 6 días"). `externalId = computrabajo:<hex de 32 del final de la URL>`. Se descartan antes de pedir el detalle las de más de 7 días y las que ya están en la cuenta.
4. **`parseComputrabajoDetail(html)`**: la descripción completa de la página de la oferta (`/ofertas-de-trabajo/oferta-de-trabajo-de-…`). Ubicar el contenedor en el fixture (encabezados "Descripción de la oferta" / "Requerimientos"); pasar por `htmlToText`. Hasta 30 detalles por búsqueda, de a 3 en paralelo, con `getText(url)` (nuevo helper al lado de `getJson`, 15 s de timeout, headers `User-Agent` de navegador y `Accept-Language: es-AR`).
5. **Modalidad → ubicación** como hace Get on Board: "Remoto" → `Remoto`; "Presencial y remoto" → `Híbrido · <ciudad>`; "Presencial" → `Presencial · <ciudad>`; sin etiqueta → `<ciudad>` (queda la advertencia "modalidad sin indicar"). `publishedAt` aproximado desde la fecha del aviso. `applyUrl: null`, sin sueldo (el publicado es de relleno).
6. **Fixtures** en `src/lib/ingest/fixtures/computrabajo-list.html` (3 tarjetas, sin scripts) y `computrabajo-detail.html`, bajados con `curl -A "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36"`. Tests en `sources.test.ts`: cantidad de tarjetas y campos, "Hace 3 días" → 3 días, híbrido → "Híbrido · Palermo", detalle → texto con los requerimientos.
7. **Riesgo:** Cloudflare puede bloquear las IP de Vercel aunque acepte `curl` desde una PC. Probar desde el Preview de la rama con "Probar filtros" antes de merge. Si bloquea, la fuente queda con `lastError` en "Portales" y las demás siguen; el plan B es el paseo manual semanal.

---

## 8. Parte F: skill `/postular` v0.3.0

Archivo `G:\KeyWords\KW-Claude-Plugin\plugins\keywords\skills\postular\SKILL.md` (ver dónde se declara la versión: `e826933` la subió a 0.2.0) y copia a `C:\Users\Kyriokes\.claude\skills\postular\SKILL.md`.

- **Preparación:** suma `get_preferences`. Las reglas (sueldo, nivel, modalidades, preferencias) salen de ahí, no de la memoria de Claude. Si el usuario dice una preferencia en el chat ("no quiero más de PHP", "mi mínimo son 3.000"), guardarla con `save_preference` / `set_search_rules` tras confirmar.
- **Revisión de la cola:** al descartar, mandar `reason` y `detail` deducidos de lo que dijo el usuario ("es PHP" → TECH/PHP; "piden alemán" → LANGUAGE/alemán; "otra vez Fueled" → COMPANY). Sin motivo dicho → sin `reason`, no se pregunta. Mencionar lo aprendido en una línea ("KeyWords ya no va a traer ofertas de PHP").
- **Postular:** `get_queue` APPROVED con `applyMode: "EXTERNAL_FORM"`. Chequeo de 10 segundos antes de completar: si la descripción muestra otro idioma, "must reside", talent pool o una tecnología central ajena, `record_result` SKIPPED con motivo en vez de llenar el formulario. Carta: `prepare_cover_letter` solo si el formulario tiene campo de carta o mensaje. Elegir una opción de un desplegable según la plantilla cuenta como TEMPLATE, no ADAPTED.
- **Cierre:** `get_queue` APPROVED con `applyMode: "UNSUPPORTED"` para listar lo que manda Sergio, agrupado por portal con sus links; y "Pide video" como hasta ahora.
- **Revisión semanal:** suma "Por qué descartaste vos" (`userReasons`) y las preferencias aprendidas.
- Notas por portal: agregar las de la experiencia del 20/10 (Recruitee, Dover, Lever privacidad, Greenhouse ciudad, Ashby, SmartRecruiters shadow DOM, Get on Board pasos, Himalayas tres clics).

---

## 9. Orden de trabajo y commits

Cada paso termina con `pnpm test`, `pnpm exec tsc --noEmit` y `pnpm exec eslint` en verde, y un commit (`feat`/`fix` en castellano como los actuales, con `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`).

1. `git checkout -b feature/postular-aprende` desde `feature/agent-postulaciones`. Copiar este plan a `.trae/documents/plan_postular_aprende.md`.
2. **A** historial: etiquetas compartidas, filtro por estado, detalle con notas.
3. **B1 + B2** schema, migración, constantes, validación (sin desplegar).
4. **B3 + B4** servidor y MCP, con tests.
5. **C1** `eligibility.ts` y `language.ts` con los casos reales en tests.
6. **C2** `run.ts`, `sources.ts` (`publishedAt`, `seniorityHint`, `salaryMaxUsdMonthly`), cron, con tests.
7. **D** cartas a demanda y limpieza.
8. **B5** web: descartar con motivo, panel de preferencias y reglas, estadísticas.
9. **E** Computrabajo con fixtures y tests.
10. **F** skill v0.3.0 (commit en KW-Claude-Plugin) y copia local.
11. `.trae/documents/pr_postular_aprende.md` con título y descripción del PR (terminada en `🤖 Generated with [Claude Code](https://claude.com/claude-code)`).
12. Push de la rama → Preview de Vercel. Probar ahí "Probar filtros" con Computrabajo marcado.

## 10. Quién hace qué

| Paso | Quién | Cuándo |
|---|---|---|
| Código, tests, migración escrita, skill, texto del PR, push de la rama | Claude | Ya |
| `pnpm prisma migrate deploy` contra Neon (dry-run antes: `pnpm prisma migrate status`) | Sergio | Cuando termine la tanda de postulaciones en curso |
| Merge a `main` (deploy a producción) | Claude, con el ok de Sergio y la migración aplicada | Después |
| Reconectar el MCP en la sesión de `/postular` (`/mcp` en una terminal interactiva o sesión nueva) para ver las herramientas nuevas | Sergio | Después del deploy |
| En el panel de la cola: marcar Computrabajo, poner "Aprobar solas desde 60", sueldo 2.500 USD / 3.500.000 ARS (o pedírselo a Claude por MCP) | Sergio | Después del deploy |
| Corregir las plantillas de la parte D.5 por MCP | Claude + Sergio | Primera sesión de `/postular` con la versión nueva |
| Tanda semanal de las UNSUPPORTED (Computrabajo, Bumeran, Accenture, ADN por mail) | Sergio | Semanal |

## 11. Verificación

- **Unitaria:** `pnpm test` (hoy 232+ tests; se suman eligibility, stack, run, sources, tools, searchStats, notes/answers/preferences). CI (`.github/workflows/ci.yml`) corre lo mismo.
- **Filtros con datos reales:** en `/user/queue` → "Probar filtros" (modo prueba, no guarda): las descartadas tienen que mostrar los motivos nuevos ("Pide alemán", "No es una vacante concreta", "Los requisitos piden Go, Python", "Repetida", "Sueldo publicado por debajo…") y las que entrarían llevan notas con "publicada hace…", "falta:" y advertencias.
- **MCP (desde una sesión con el MCP reconectado):** `get_preferences` devuelve reglas y lista; `review_offers` con `skip: [{ id, reason: "TECH", detail: "PHP" }]` devuelve `learned` y la preferencia aparece en el panel; `get_queue({ status: "APPROVED", applyMode: "EXTERNAL_FORM" })` no trae UNSUPPORTED; `add_offer` con link de Indeed queda `UNSUPPORTED`; `prepare_cover_letter` genera una carta; `search_now` informa "aprobadas solas" y "cerradas".
- **Web:** historial filtra por estado y recuerda el filtro al recargar; "Descartar" pide motivo y avisa lo aprendido; estadísticas muestran "Por qué descartaste vos".
- **Computrabajo:** desde el Preview de Vercel, "Probar filtros" con la fuente marcada trae tarjetas con descripción (si da error de Cloudflare, queda registrado y se decide si se mantiene).
- **Sesión real:** una tanda de `/postular` con la skill 0.3.0: la primera llamada a `get_queue` APPROVED trae solo formularios de Claude, un descarte con motivo aprende, y la carta solo se pide donde hay campo.

## 12. Fuera de alcance (para después)

- Buscojobs, Bumeran/ZonaJobs e Indeed como fuentes (solo navegador o casi todo Senior).
- Resolver el link del ATS de Himalayas en el servidor (403 desde Vercel): sigue siendo el agente con `formUrl`.
- Borrador `mailto:` para ADN Recursos Humanos; video de presentación; ficha de entrevista (fase 4 del plan anterior).
