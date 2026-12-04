# Plan: postular al máximo durante el mes de Max 5x

Período: del 19/10 al ~19/11/2026, con el plan Max 5x pagado.
Objetivo: **30 a 40 postulaciones por día** a ofertas con las que es razonable esperar una entrevista.
Tiempo disponible: unas 2 horas por día para confirmar envíos.

---

## 1. Dónde estamos hoy

**Lo que ya funciona**, porque está en producción (`origin/main` = `feature/agent-postulaciones`):

- **Búsqueda diaria.** El cron corre a las 08:00 ART (`vercel.json`). Consulta Remotive, Remote OK, Himalayas, Get on Board y los ATS que sigas (Greenhouse, Lever, Ashby), y deja en la cola (READY) lo que coincide con tus puestos y tu CV.
- **Cola en `/user/queue`.** Ahí aprobás o descartás cada oferta. La carta se genera sola con la IA gratuita.
- **MCP `keywords` y skill `/postular`.** Claude abre el formulario en Chrome, lo completa, te pide un "sí" y registra en KeyWords qué respondió.

**Los datos reales de tu cuenta, al 19/10:**

| | Cantidad |
|---|---|
| Postulaciones enviadas (APPLIED) | 43 en 6 meses, ~30 de LinkedIn y cargadas a mano |
| Ofertas en la cola (READY / APPROVED) | **0** |
| Ofertas que trajo la búsqueda automática | 1, un "Senior ServiceNow Developer", que descartaste |
| Respuestas tipo | 9 |
| Cartas modelo | 2 (ES y EN) |
| Video de presentación | **ninguno** |

**Por qué la cola está vacía:**

1. **Las fuentes traen poco de desarrollo para Argentina.**
   - Remotive (200 ofertas), Remote OK (~100) y Himalayas (60) devuelven lo último publicado **de todas las áreas**.
   - Casi todo es marketing, ventas, etc., o es "US only".
   - Get on Board es la única fuente pensada para LatAm.
   - No seguís ninguna empresa en su ATS.
2. **El filtro de puesto exige el rol exacto.** Un "Software Engineer" se clasifica como "Software Developer". Si ese rol no está en tus puestos deseados, la oferta queda afuera.
3. **No hay filtro de ubicación ni de seniority.** Se podría colar un "Senior ServiceNow" o un "US citizens only", y gastarías tokens abriendo formularios que te descartan solos.
4. **El volumen está limitado.**
   - Entran 10 ofertas por búsqueda por defecto.
   - El cron corre una vez por día; el plan Hobby de Vercel no deja más seguido.
   - La IA gratuita genera hasta 30 cartas por día.

**Respuestas tipo que hoy te descartan automáticamente (las más urgentes):**

| Pregunta | Respuesta actual | Problema |
|---|---|---|
| ¿Autorizado a trabajar en el país de la oferta? | "No…" | En una oferta de Argentina es falso. En una remota como contractor, el "No" te filtra de entrada. |
| ¿Necesitás sponsorship de visa para EE.UU.? | "Yes" | En los ATS es la pregunta eliminatoria clásica. Para un trabajo remoto desde Argentina como contractor, **no** necesitás sponsorship. |

---

## 2. Qué ofertas cuentan como postulables

Lo que elegiste:

- **Seniority:**
  - Trainee, Junior y Semi Senior entran siempre.
  - Senior entra solo si piden **hasta 5 años** y el score es **≥ 60**.
  - Lead, Staff, Principal, Manager, Head, Director y Architect quedan afuera.
- **Modalidad:** se aceptan tres.
  - Remoto desde Argentina: LatAm, Americas o worldwide, en relación de dependencia o como contractor.
  - Híbrido en CABA/GBA.
  - Remoto con horario de EE.UU., si no exige vivir allá.
  - **Presencial no.**
- **Bloqueos que descartan la oferta:**
  - Ciudadanía o security clearance.
  - "Must reside in / be located in" un país que no sea Argentina ni la región.
  - Presencial o híbrido fuera de Buenos Aires.
  - Exigir permiso de trabajo de EE.UU., la UE o el Reino Unido.
- **Mudarse (relocation) no es un bloqueo automático:**
  - Entra solo si la oferta publica un sueldo por encima de tu pretensión (2.500 USD por mes).
  - Llega a la cola con la marca "pide mudanza" y la decidís vos.
  - Si no publica sueldo, se descarta.
- **Tecnologías:** score ≥ 40, es decir, que tu CV tenga al menos el 40% de las keywords de la oferta.

---

## 3. Fases

Cada paso dice quién lo hace: **Vos**, **Claude** (en una sesión como esta) o **Claude + vos**.

### Fase 0: preparación (día 1, sin código, ~1 h tuya)

Es lo que más rinde: arregla los descartes automáticos y deja todo listo para la primera tanda.

1. **Claude + vos: corregir las respuestas tipo.** Claude te propone el texto, vos confirmás y Claude lo guarda con `save_answer_template`.
   - Autorización para trabajar:
     - Argentina → "Yes, I'm an Argentine citizen".
     - Otro país → "I'm based in Argentina and work remotely as an independent contractor; no work authorization or sponsorship is needed for remote contracting".
   - Sponsorship → "No. I'd work remotely from Argentina as a contractor".
   - Respuestas nuevas, unas 20:
     - Años de experiencia, general y por tecnología. React, Node y TS: 3+.
     - GitHub, que hoy falta; solo tenés portfolio.
     - Mudarse: No. Contractor: Yes. Superposición horaria: GMT-3, cubro el horario de EST completo.
     - Inglés C1. Nivel de estudios: UTN en curso más Henry. Preaviso.
     - Pretensión en USD por mes (2.500), por hora (≈ 15 USD) y en ARS para ofertas locales. **Vos definís el monto en ARS.**
     - "¿Cómo nos conociste?" → nombre del portal.
     - Género y preguntas EEO → "Prefer not to say / Decline to self-identify".
     - "Contanos un proyecto del que estés orgulloso": KeyWords; alternativas, AOE2-bo-coach y Bastardos DayZ.
     - "¿Por qué querés trabajar acá?": guía para adaptarla en 2 líneas a cada oferta.
2. **Vos: exportar el CV a PDF**, en inglés y en español, a una carpeta fija, por ejemplo `G:\KeyWords\CV\CV_Sergio_Ferrari_Bryce_EN.pdf`. **Claude** guarda esa ruta como respuesta tipo con el tag `cv-file`, para subir el archivo en los formularios.
3. **Claude + vos: video de presentación.**
   - Claude te escribe un guion de 60 a 90 segundos en inglés: quién sos, stack, KeyWords y qué buscás.
   - Vos lo grabás y lo subís a YouTube como "No listado", o a Loom.
   - Vos pegás el link en KeyWords → Plantillas → Video.
4. **Vos: elegir los puestos deseados** en Mi perfil. Sugerencia: Full Stack Developer, Frontend Developer, Backend Developer, **Software Developer**, Web Developer y AI/ML Engineer. Sin "Software Developer" se pierden todos los "Software Engineer".
5. **Vos: en la cola, activar la búsqueda** con todas las fuentes, score mínimo 40 y máximo 25 por búsqueda (lo que permite hoy).
6. **Claude + vos: primera tanda de prueba** de 3 postulaciones con `/postular`, para medir cuánto % del límite semanal gasta cada una. Con ese número se calibra cuántas entran por día.

### Fase 1: filtros para no gastar en ofertas imposibles (días 1-2, código) — código listo el 19/10

**Estado al 19/10:** el código está terminado, pero falta la migración y el deploy.

- **Tests:** 232 pasan. Los tipos compilan y el lint no tiene errores nuevos.
- **Calibración con ofertas reales de ese día:**
  - Get on Board: de 134 ofertas de desarrollo pasan 65, todas remotas para LatAm o worldwide, o híbridas en Buenos Aires.
  - Remote OK: pasan 14 de 23.
  - Remotive trajo solo 12 ofertas y Himalayas no aportó ninguna válida; se corrige en la fase 2.
- **Además de lo planeado:**
  - Get on Board ahora informa modalidad, ciudad y países permitidos. Antes un presencial en Santiago pasaba como válido.
  - Herramientas MCP `get_desired_positions` y `set_desired_positions`.
  - Límites: 60 ofertas por búsqueda y 60 cartas por día.
- **Queda para la fase 2:** que una oferta con mudanza pase si publica un sueldo mayor a 2.500 USD. Get on Board ya trae `min_salary` y `max_salary`.

**Claude** escribe el código; **vos** corrés la migración (ver "Base de datos").

1. **Módulo nuevo `src/lib/ingest/eligibility.ts`**, con funciones puras y testeables:
   - `detectBlockers(job)`: busca, con expresiones regulares, frases en inglés y español en la ubicación y la descripción. Devuelve los motivos.
     - Ciudadanía o clearance: "US citizen", "green card", "security clearance".
     - "Must be located/reside in…", "relocation", "EU work permit".
     - Presencial u "on-site" fuera de Buenos Aires.
   - `classifyWorkMode(job)`: remoto LatAm/worldwide, remoto con horario de EE.UU., híbrido o presencial en BA, o fuera de alcance.
   - `extractYearsRequired(description)`: lee "3+ years", "5 años de experiencia", etc. y toma el mayor de la sección de requisitos.
   - `seniorityAllowed(seniority, title, years, score)`: aplica la regla del punto 2. Usa el seniority que ya calcula `classifyJobTitle` (`src/lib/positions/classify.ts`) y suma los títulos de manager, head, director y architect.
2. **Integrarlo en `runJobSearch`** (`src/lib/ingest/run.ts`), ordenado de lo más barato a lo más caro:
   - Primero los duplicados, el rol por título, la ubicación y los bloqueos.
   - Recién al final la detección de keywords y el score.
   - Las que entran guardan en `notes` un resumen, por ejemplo "Remoto LatAm · pide 3 años · score 58".
3. **Modo prueba (`dryRun`)** en `runJobSearch` y un botón **"Probar filtros"** en `src/components/JobSearchPanel.tsx`.
   - Muestra qué entraría y por qué se descartó cada oferta, por ejemplo "US only", "Senior, pide 8 años" o "score 22". No guarda nada.
   - Así calibramos los filtros sin llenar la cola de ruido ni tocar la base a mano.
4. **Configuración por usuario** en `JobSearchSettings`:
   - `workModes String[]`.
   - `seniorityPolicy String`, con valores FLEXIBLE, JUNIOR_ONLY y ANY.
   - Más sus campos en `jobSearchSettingsSchema` (`src/lib/validation.ts`) y en el panel.
5. **Postulaciones que el agente no puede completar.**
   - Workday, HiringRoom, Computrabajo, Bumeran, LinkedIn e Indeed piden cuenta o están vedados.
   - Esas ofertas entran con `applyMode: "UNSUPPORTED"` para que Claude no gaste tokens abriéndolas.
   - Las mandás vos en una tanda semanal.
6. **Tests** en `eligibility.test.ts`, con fragmentos reales de ofertas: US only, LatAm, híbrido en Palermo, Senior con 4 años, Lead.

### Fase 2: más ofertas que encajan (días 2-4, código) — en producción el 19/10

**Estado al 19/10:** en producción, salvo lo que queda pendiente.

- **Hecho:**
  - **Himalayas** busca por puesto con `country=AR` y trae solo ofertas abiertas a Argentina.
  - **Jobicy** es una fuente nueva: remoto para LatAm y Argentina.
  - **Get on Board** consulta todos los puestos, con 50 ofertas por pedido.
  - **La regla del título** descarta "Golang Kubernetes" o "Java + Angular" cuando no tenés ninguna de esas tecnologías.
  - **Herramientas MCP nuevas:** `search_now` y `review_offers`, y `get_queue` ahora devuelve las notas.
- **Resultado al probar los filtros:** 517 ofertas revisadas y 58 nuevas que entrarían, además de las 15 ya cargadas en la cola.
- **Empresas en ATS (guardadas el 19/10):**
  - Se revisaron 215 empresas candidatas y se siguen 24.
  - **Greenhouse:** canonical, arionkoder, clara, mozilla, wizeline, consensys, turing, santex, teravision, planetscale, scaleai, vtex.
  - **Ashby:** supabase, railway, webflow, resend, mural, nubank, posthog, alchemy, clerk.
  - **Lever:** despegar, toptal, dlocal.
  - Ese día sumaron 7 ofertas válidas, de 58 a 65. Las grandes de EE.UU. (Stripe, Vercel, GitLab) casi no tienen vacantes para Argentina.
- **Workable y SmartRecruiters** (`d5448e8`, 20/10):
  - **Workable:** se lee el widget público, que trae las descripciones en un solo pedido.
  - **SmartRecruiters:** se toman las publicaciones en Argentina y se pide el detalle de cada una.
  - Se revisaron 79 empresas candidatas y casi ninguna tiene vacantes de desarrollo para Argentina. Se siguen workable:workstate y workable:hirehawk, con lo que quedan 26 empresas.
- **Sugerencia de empresas** (`a3d76a7` y `69f69a2`, 20/10):
  - El panel sugiere seguir las empresas cuyas páginas de empleo aparecen en los links de tus ofertas. Las descartadas no cuentan.
  - `record_result` guarda en `formUrl` el formulario real donde se postuló, así las postulaciones que entran por un portal también enseñan empresas nuevas.
- **Sueldo y excepción de mudanza** (`1fcd941`, 20/10):
  - En producción y con la migración aplicada. El mínimo para aceptar mudanza quedó en 2.500 USD por mes.
  - El sueldo publicado se lee en USD por mes. Ese día lo publicaba el 32% de las ofertas.
  - Una oferta que pide mudanza entra si el sueldo supera el mínimo configurado. Ese día ninguna oferta de los portales pedía mudanza.
- **Lo que dejó la primera sesión real de `/postular`** (`d1b1505`, 20/10):
  - **Remote OK, desactivado:** pide suscripción paga para abrir el link de postulación, y las 3 postulaciones que fallaron venían de ahí.
  - **Filtros nuevos:** se descartan las pasantías sin sueldo y las tareas para entrenar IA.
- **Pendiente:**
  - Descartar las ofertas que nombran en el título una región que no es la tuya, como "(Europe)".

1. **Pedir solo desarrollo** en las fuentes que ya existen (`src/lib/ingest/sources.ts`):
   - Remotive: `category=software-dev`, un solo pedido; ellos piden pocas consultas por día.
   - Get on Board: todos tus puestos (hoy usa 5), `per_page` 50 y la categoría programación.
   - Himalayas y Remote OK: revisar si aceptan búsqueda o país. Si no, quedan como están y el filtro de la fase 1 limpia.
2. **Fuentes nuevas con API pública** (antes de sumarlas, verificar que el endpoint responda):
   - **Jobicy**, que filtra por región LatAm y por industria dev.
   - **Working Nomads**.
3. **ATS nuevos por empresa:**
   - **Workable** y **SmartRecruiters**, con un parser cada uno y su test con una respuesta real.
   - Muchas startups de LatAm usan Workable.
4. **Lista inicial de empresas** que contratan desde Argentina en remoto en Greenhouse, Lever, Ashby o Workable.
   - **Claude** la investiga y verifica que cada board responda y tenga ofertas.
   - **Vos** elegís cuáles seguir.
   - Hay que subir `LIMITS.atsBoards` de 30 a 100.
5. **Sumar empresas solas:** cuando cargues o apliques a una oferta con link de Greenhouse, Lever, Ashby o Workable, KeyWords te sugiere seguir esa empresa.
6. **Límites** (`src/lib/validation.ts` y `src/actions/job-search-actions.ts`):
   - `searchMaxPerRun` de 25 a 60, con 40 por defecto.
   - `coverLettersPerDay` de 30 a 60.
7. **Buscar al empezar cada sesión.** Tool MCP nueva `search_now` en `src/lib/agent/tools.ts`, que respeta el mínimo de 1 hora entre búsquedas.
   - `/postular` la llama al empezar. Es la forma de buscar más de una vez por día sin depender del cron.
   - Comparte el código con `runJobSearchNow`.

### Fase 3: `/postular` más rápido y más barato (días 3-5) — skill actualizada el 19/10

**Estado al 19/10:** la skill está actualizada, pero todavía no se probó en una sesión real.

- **Hecho:**
  - Skill v0.2.0 en KW-Claude-Plugin (`e826933`) y en la copia instalada en `~/.claude/skills/postular`.
  - `search_now` al empezar cada sesión.
  - La tanda se muestra en una tabla y se aprueba en el chat con `review_offers`.
  - Tandas de 10.
  - El CV se sube desde la ruta de la plantilla `cv-file`.
  - Las ofertas que piden video quedan en "Pide video".
  - Resumen fijo antes de cada envío y notas por portal.
- **Aprobar en bloque** (`71e5d63`, 20/10):
  - En "Por aprobar" hay una barra para aprobar todas las ofertas con match igual o mayor a un valor, con confirmación.
  - Las cartas se generan después, de mayor a menor match, hasta el límite diario o el tiempo de la función.
- **Pendiente:**
  - Guardar en KeyWords el CV en dos idiomas, con su archivo.
  - Probar la skill en una sesión real y ajustarla.

1. **Aprobar desde el chat.** Tool MCP nueva `set_status`, solo para pasar de READY a APPROVED o a SKIPPED.
   - `/postular` te muestra la tanda en una tabla: puesto, empresa, modalidad, años pedidos y score.
   - Vos respondés, por ejemplo, "aprobá 1, 3, 5-9".
   - No hace falta ir a la web a aprobar.
2. **Aprobar en bloque en la web.** En `src/components/QueueBoard.tsx`, un botón "Aprobar todas las de score ≥ X", con confirmación.
3. **Cambios en la skill** (`G:\KeyWords\KW-Claude-Plugin\plugins\keywords\skills\postular\SKILL.md`, que después se reinstala):
   - Tandas de 10 en lugar de 5.
   - **Resumen corto antes de cada envío.** Las respuestas que salieron de una plantilla van en una sola línea; se detallan solo las nuevas o adaptadas. Sigue siendo **un "sí" por postulación**: esa regla no cambia.
   - **Una sección por ATS** (Greenhouse, Lever, Ashby, Workable): dónde está el botón para subir el CV, qué preguntas eliminatorias suelen hacer y cómo confirman el envío. Así Claude no explora el formulario cada vez y gasta menos tokens.
   - Subir el CV con `file_upload` desde la ruta guardada con el tag `cv-file`. Si el formulario pide video, pegar el link de `mediaAssets`.
   - **CV en dos idiomas dentro de KeyWords.** Cada CV guarda su idioma (EN/ES), el link público al PDF y la ruta local del archivo. `get_candidate` devuelve los dos y `/postular` elige según el idioma de la oferta, sin depender de una respuesta tipo.
     - Hoy los PDF están en `G:\Portfolio-2\public`.
     - Ya están publicados en `portfoliosergiofb.vercel.app/CV_SERGIO_FERRARI_BRYCE_EN.pdf` y en `/CV_SERGIO_FERRARI_BRYCE.pdf`.
   - Como máximo 2 postulaciones por empresa en el mes.
   - **Ofertas que piden video:** hasta que tengas el video grabado, se registran como `NEEDS_USER` con la nota "Pide video" y se apilan. Cuando el video esté, se retoman todas juntas.
   - Usar **Sonnet** para `/postular`, con la clave `model` en el frontmatter de la skill si Claude Code la soporta; si no, elegirlo a mano en la sesión. Así te queda Opus para AOE2-bo-coach y tus páginas.
4. **Cargar ofertas de LinkedIn**, que fue tu canal principal:
   - **Si la oferta es "Apply on company site":** abrís el link externo y lo pegás en el chat. Claude lo carga con `add_offer` como APPROVED y aplica en el ATS de la empresa.
   - **Si es Easy Apply:** la seguís mandando vos, unas 10 por día. KeyWords te da las respuestas listas en Plantillas.
   - Claude no navega LinkedIn: su ToS prohíbe la automatización y te pueden restringir la cuenta.

### Fase 4: seguimiento y entrevistas (desde la semana 2)

1. **Domingos (Claude + vos, 15 min):**
   - Cuántas enviaste por fuente.
   - Cuántas respuestas, rechazos y entrevistas tuviste.
   - Qué fuentes o filtros conviene cortar o aflojar.
2. **Cuando una postulación pase a INTERVIEW:** Claude te prepara una ficha:
   - Qué hace la empresa y qué pide el puesto.
   - Preguntas técnicas probables según el stack.
   - Tus 3 historias para contar: IAF legacy, KeyWords y la mentoría en Henry.
   - Preguntas para hacerles.
3. **Portfolio:** fijar KeyWords y AOE2-bo-coach en el perfil de GitHub, con README, deploy y capturas. Es más convincente que la cantidad de commits.

---

## 4. Rutina diaria (desde el día 3)

| Hora | Quién | Qué |
|---|---|---|
| 08:00 | Cron | Busca y llena la cola |
| Sesión 1 (~1 h) | Claude + vos | `/postular` en Sonnet: `search_now`, te muestra la tanda, aprobás en el chat y aplica con un "sí" por cada una. 15 a 20 postulaciones. |
| Sesión 2 (~1 h) | Claude + vos | Otra tanda, más los links externos que juntaste de LinkedIn. 15 a 20 postulaciones. |
| Cuando quieras | Vos | Easy Apply en LinkedIn y las UNSUPPORTED (Workday, HiringRoom): unas 10 |
| Domingo | Claude + vos | Revisión semanal (fase 4) |

**Cuidar el límite semanal:** con la medición del día 1 se calcula cuántas postulaciones entran por semana sin quedarte sin margen para tus proyectos.

- Si cada una gasta mucho, primero se recortan tokens (secciones por ATS, sin capturas, Sonnet) y después se baja el volumen.
- `/postular` corre siempre en sesiones nuevas y cortas.

---

## 5. Base de datos

Según tu regla, **la migración la corrés vos**. Claude la deja escrita en `prisma/migrations/2026102xxxxxxx_job_search_filters/migration.sql`. Solo agrega columnas con valor por defecto, sin borrar nada.

Orden para no romper producción:

1. **Vos:** corrés la migración contra Neon con `pnpm prisma migrate deploy`.
2. **Claude:** recién después hace merge o push a `main`, que dispara el deploy en Vercel.

---

## 6. Cómo verificar cada fase

- **Tests:** `pnpm test`, con los tests nuevos de `eligibility.test.ts` y de los parsers de cada fuente, armados con respuestas reales; más `pnpm lint` y `pnpm exec tsc --noEmit`. Lo mismo que corre el CI (`.github/workflows/ci.yml`).
- **Filtros:** en `/user/queue`, botón "Probar filtros".
  - Revisamos juntos qué entraría y qué se descarta.
  - Se ajustan las reglas hasta que lo descartado sea realmente imposible y lo que entra tenga sentido.
- **Búsqueda real:** "Buscar ahora" debería dejar en la cola entre 20 y 40 ofertas válidas por día. Si quedan menos, se suman empresas de ATS.
- **Postulación real:** una tanda de 3 con `/postular`.
  - Hay que confirmar que suba el CV, que use las respuestas nuevas y que `record_result` registre todo.
  - Medir el % del límite semanal antes y después.

---

## 7. Calendario

| Días | Qué |
|---|---|
| 19-20/10 | Fase 0 completa. Fase 1 (filtros y modo prueba). Primeras postulaciones con lo que ya hay. |
| 21-23/10 | Fase 2 (fuentes y empresas) y fase 3 (aprobar desde el chat, skill más rápida) |
| 24/10 → 19/11 | Rutina diaria, con 30 a 40 por día. Revisión cada domingo. |
| ~16/11 | Decidir si seguís con Max 5x o volvés a Pro (ver memoria del plan) |

**No esperamos a que todo esté terminado para postular.** Desde el día 1 se aplica con lo que ya funciona, y cada fase suma volumen.
