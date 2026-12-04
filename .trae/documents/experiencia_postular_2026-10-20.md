# Experiencia con `/postular` (20/10/2026): qué pasó y qué mejorar en KeyWords

Este documento es para una conversación nueva cuyo objetivo es mejorar KeyWords. Resume la primera tanda real de postulaciones hechas con la skill `/postular` y deja propuestas ordenadas por impacto. Se escribió para que otro modelo pueda leerlo y empezar sin el historial de la sesión.

## Estado al 21/10/2026: qué de este documento ya está hecho

Casi todas las propuestas salieron en `main` con la versión "postular aprende" (`plan_postular_aprende.md`, commits `30cd888`, `02af4ba` y `3e0d950`). **La sección "Por dónde empezar" del final ya no aplica.** Lo que queda abierto está al final de esta tabla.

| Propuesta | Estado |
|---|---|
| 1. Filtros al ingresar | Hecho: idioma del aviso, idioma requerido, "no es una vacante", IA y voluntariado en el cuerpo, nivel deducido, sueldo, frases a evitar, stack de los requisitos (`eligibility.ts`, `run.ts`). |
| 2. Motivo del descarte | Hecho: `review_offers` y `record_result` aceptan `{ id, reason, detail }`; los descartes por tecnología o empresa quedan como preferencia aprendida. |
| 3. Duplicados entre fuentes | Hecho en `run.ts` (misma empresa y título en los últimos 45 días) y tope por empresa. |
| 4. Link de Himalayas | No se puede resolver en el servidor: Himalayas responde 403 desde Vercel. Sigue resolviéndolo el agente y se guarda con `formUrl`. |
| 5. Notas más ricas | Hecho: fecha de publicación, "falta: …" y advertencias. |
| 6. Cartas a demanda | Hecho: `prepare_cover_letter`; ya no se generan al aprobar. |
| 7. `lastAdapted` | Hecho (`src/lib/applications/answers.ts`). |
| 8. Versión del MCP | Hecho: `get_candidate` devuelve `serverVersion` (0.2.0). |
| 9. `applyMode` en `get_queue` | Hecho. |
| 10. Portales que siempre piden acción | Hecho en `applyMode.ts` (Indeed, LinkedIn, EmpleosIT, JobLeads, Remote OK, Workday...). El 21/10 se sumaron los SuccessFactors (`successfactors.eu`, `careers.capgemini.com`). |
| 11. Ofertas cerradas | Hecho en `run.ts` para Greenhouse, Lever, Ashby y Workable. |
| Get on Board: nivel ("Senior") | Hecho el 21/10 en la rama `feature/postular-mejoras`. **Este documento se equivocaba:** la API sí trae el nivel, hay que pedirlo con `expand=["seniority"]`. |
| Formularios que prohíben IA, evaluaciones previas, otro país | Van en la skill `/postular` 0.5.0 (se chequean al abrir la oferta). No se detectan al ingresar, porque el texto sale del formulario y no de la descripción. |
| Himalayas "Argentina only" | Ya se guarda: `himalayasLocation` pone los países en `location`. |

**Sigue abierto:**
- Borrador de mail (`mailto:`) para ADN Recursos Humanos.
- Resolver al ingresar el link de la empresa cuando Jobicy pide iniciar sesión.
- Para las ofertas de Indeed, la skill 0.5.0 busca la oferta en el sitio de la empresa. Al ingresar todavía no se resuelve.
- Un texto técnico en inglés publicado (lo pidió Sticker Mule): lo tiene que escribir el usuario.

## Contexto

- **Qué es `/postular`:** una skill de Claude Code (`~/.claude/skills/postular/SKILL.md`, también en el plugin KW-Claude-Plugin). Usa dos herramientas:
  - el servidor MCP de KeyWords (`https://kwtools.vercel.app/api/mcp`, código en `src/lib/agent/tools.ts`);
  - Claude in Chrome, que completa los formularios en el Chrome del usuario.
- **Flujo:** `get_candidate` → `list_answer_templates` → `search_now` → `get_queue` (READY) → el usuario aprueba → `get_queue` (APPROVED) → por cada oferta, `get_application`, completar el formulario, mostrar un resumen, esperar el "sí" del usuario, enviar y llamar a `record_result`.
- **Reglas del usuario** (memoria `job-search-criteria`):
  - Junior y Semi Senior siempre.
  - Senior solo si pide 5 años o menos y el match es de 60% o más.
  - Remoto desde Argentina, o híbrido en CABA/GBA.
  - Sueldo: USD 2.500 por mes, o ARS 3.500.000 en ofertas locales.
  - Quedan afuera los trabajos de entrenar IA y los no remunerados.
  - Meta: 30 a 40 postulaciones por día.
- **Cómo se corrió:** con Opus 5.5 (la regla del usuario pide Sonnet), el 20/10/2026, en una sola sesión larga que se compactó dos veces.

## Resultados en números

| Resultado | Cantidad | Detalle |
|---|---|---|
| Enviadas (APPLIED) | 16 | Recruitee 5, Dover 3, Ashby 2, Lever 2, Greenhouse 2, SmartRecruiters 1, Get on Board 1. Casi todas se encontraron en Himalayas. |
| Descartadas al revisarlas | 22 | Ver la sección de descartes. Son más que las enviadas. |
| Requieren acción del usuario (NEEDS_USER) | 11 | 6 con link de Indeed, 3 de EmpleosIT con CAPTCHA, 1 de JobLeads que pide cuenta, 1 de Remote OK que pide suscripción paga. |
| Siguen aprobadas | 43 | 13 son UNSUPPORTED (Bumeran, Computrabajo, Accenture/Workday, ADN por mail) y 30 son EXTERNAL_FORM con match de 40% a 50%. |

**La conclusión más importante:** de las ofertas aprobadas que se revisaron en detalle, más de la mitad terminaron descartadas. Los motivos estaban en la descripción y se podían detectar con reglas fijas al ingresar la oferta. Cada descarte tardío gasta tokens, porque hay que abrir la oferta y a veces el formulario, y además gasta una pregunta al usuario.

## Por qué se descartaron 22 ofertas aprobadas

| Motivo | Ofertas | ¿Se podía detectar al ingresar? |
|---|---|---|
| La tecnología central del puesto no está en el CV (Go, PHP/WordPress/Drupal, Python/Django/FastAPI, Elixir, Java/Spring, Web3, Strapi/Puppeteer) | Draftboard, Ready (Node+PHP), Aktos, New Reach Education, Dev Technology Group, Fueled ×2, Marketup Media, Zarego, Nodeworthy, TalentCross | Sí: el título o los requisitos "must" nombran la tecnología y `detectKeywords` del CV no la tiene. |
| Pide otro idioma (griego, alemán, ruso) | Marketup Media (aviso en griego), Parqet (alemán fluido), Draftboard (ruso) | Sí: idioma del aviso, más frases como "fluent German", "Russian speaker". |
| La ubicación real aparece recién en el formulario | CyberArrow (solo Bucarest, Katmandú o Lisboa), Espeo (viajes mensuales a Poznań), Parqet (vivir en Europa) | En parte: Parqet y Espeo lo decían en el aviso; CyberArrow solo en las opciones del formulario. |
| No es un puesto real | Espeo ×2 (talent pool), Xperteez ×2 (entrenar IA, pago por tarea, entrevista con IA), SIL International (voluntario) | Sí: "talent pool", "always recruiting", "volunteer", "paid per task", "AI interview". |
| Oferta cerrada | Powerprozesse (Recruitee dice que el puesto no existe) | Sí, revisando el link o la API del ATS. |
| Repetida o de la misma empresa | Fueled (Jobicy y Himalayas), Resend Trust & Safety (ya se postuló a otra de Resend), Ready PHP (ya se postuló a la de Go) | Sí: misma empresa y título parecido en varias fuentes. |
| Senior con match menor a 60% | Zarego (53%), NeueHealth "Software Engineer 4" (53%) | Sí, pero la regla no se aplicó porque la oferta no estaba marcada como senior: el nivel salía de la descripción o del "4" del título. |
| Exige experiencia en un rubro | Hire Hangar (logística o transporte de carga, obligatorio) | Difícil con reglas; conviene una nota de advertencia. |

### Por qué pasaron los filtros actuales

Revisado en `src/lib/ingest/eligibility.ts`:
- `UNPAID_TITLE` busca "volunteer" solo en el título, y `UNPAID_BODY` no incluye "volunteer". El título de SIL no lo decía y la descripción sí.
- `AI_TASKS` solo mira el título. Xperteez usa títulos normales ("Frontend Engineer") y lo de entrenar IA está en la descripción.
- La seniority se toma del campo `seniority` de la oferta. Si el título no dice "Senior", queda en null y no se pide el 60%.
- No hay ningún chequeo de idioma del aviso, de idiomas requeridos, de tecnologías centrales faltantes, de talent pools ni de duplicados entre fuentes.

## Problemas del programa y propuestas

Ordenadas por impacto. Cada una dice dónde tocar.

### 1. Filtrar más al ingresar la oferta (impacto alto)

Agregar a `checkEligibility` (`src/lib/ingest/eligibility.ts`) bloqueos o advertencias con reglas fijas, con sus tests en `eligibility.test.ts`:
- **Idioma del aviso:** si no es castellano ni inglés, bloquear. Ya existe `detectLanguage` en `src/lib/applications/language.ts`, pero solo distingue es/en; habría que agregar "otro".
- **Idiomas requeridos:** "fluent German", "alemán", "Russian-speaking", "Portuguese required" y parecidos.
- **No es un puesto real:** "talent pool", "always recruiting", "volunteer" en la descripción, "paid per task", "per task", "AI interview", "train AI models".
- **Seniority desde la descripción:** "Senior" en el primer párrafo y niveles numéricos ("Engineer 4", "Engineer III" o más). Si es senior, aplicar `SENIOR_MIN_SCORE`.
- **Tecnología central faltante:** si el título nombra un lenguaje o framework (Go, PHP, Python, Java, Elixir, Ruby, Drupal, WordPress, Flutter…) que el CV no tiene, bloquear o bajar el puntaje. El diccionario ya está en `detectKeywords` (`src/lib/keywords/dictionary.ts`).

### 2. Guardar el motivo de cada descarte (impacto alto)

Hoy `review_offers` (`src/lib/agent/tools.ts`, línea ~408) recibe `skip: string[]` sin motivo, y la oferta pasa a SKIPPED sin explicación. Solo los descartes hechos con `record_result` llevan notas. En esta sesión, 20 de los 22 descartes se hicieron con `review_offers` y su motivo se perdió.

**Propuesta:** aceptar `skip: { id, reason }[]`, o un `reasons` aparte, con una categoría fija (TECH, LANGUAGE, LOCATION, NOT_A_JOB, CLOSED, DUPLICATE, SENIORITY, OTHER) más el texto. Guardarlo en `notes` o en un campo nuevo, y mostrarlo en `get_search_stats` para ajustar los filtros del punto 1 con datos. La skill ya pide en la revisión semanal "qué motivo de descarte se repite", pero hoy ese dato no existe.

### 3. Duplicados entre fuentes (impacto medio)

La misma oferta llega por más de un portal. Casos de esta sesión:
- Fueled: Jobicy y Himalayas.
- Canonical "Web Frontend Engineer": Himalayas y Greenhouse.
- Talent Sam: dos búsquedas casi iguales.

**Propuesta:** al guardar (`src/lib/ingest/record.ts`), comparar empresa normalizada más título normalizado contra las ofertas de los últimos 30 días. Si coinciden, no crear otra o marcarla como repetida. Si una de las dos viene directo del ATS (Greenhouse, Lever, Ashby), quedarse con esa, porque trae el link del formulario.

### 4. Himalayas: el link del formulario no viene (impacto medio)

Unas 35 de las aprobadas son de Himalayas, con `applyUrl: null`. Cada postulación tiene que pasar por estos pasos:
1. Abrir la página de Himalayas. A veces aparece un chequeo de Cloudflare que tarda unos segundos.
2. Tocar "Apply now".
3. Tocar "I'm ready to apply" en el modal, que abre el ATS en otra pestaña.

Algunas ofertas piden una cuenta de candidato en Himalayas; el usuario la creó durante la sesión. Una vez el navegador se colgó en esa página (timeout de CDP).

**Propuesta:**
- Averiguar si la API de Himalayas da el link de postulación. Si no lo da, resolverlo una sola vez, por ejemplo al aprobar, y guardarlo.
- `record_result` ya guarda `formUrl` como `applyUrl`. Usar ese dominio para sugerir seguir a la empresa en su ATS. La idea ya existe; falta comprobar que funcione.

### 5. Notas de la oferta demasiado pobres (impacto medio)

Las ofertas que vienen de las APIs traen notas como "Remoto · match 50%". Las que cargó Claude a mano traían seniority, años, stack, modalidad y advertencias, y con eso se podía decidir sin abrir la oferta. Con las notas pobres, el agente tiene que leer la descripción entera de cada una.

**Propuesta:** armar `summary` en `checkEligibility` con más datos fijos: idioma del aviso, tecnologías que faltan (las 3 principales), fecha de publicación y advertencias del punto 1.

### 6. Cartas: se generan muchas que no se usan (impacto medio)

- Solo 4 de los 16 formularios tenían campo para carta: Ready (Recruitee), Alpaca (Greenhouse), Pixibo (mensaje en SmartRecruiters) y Catch Creation (Greenhouse). Ashby, Lever, Dover y la mayoría de los Recruitee no lo tienen.
- En los 4 casos el agente reescribió la carta a mano. Algunas de las que generó KeyWords estaban en el idioma equivocado y la de Draftboard inventaba experiencia con Go. Esto se arregló en `6c7c022` (idioma explícito, carta modelo por idioma y chequeo de tecnologías). Las cartas viejas siguen guardadas y se pueden regenerar con "Regenerar carta".
- Cada aprobación dispara la carta en segundo plano (`prepareCoverLetters` en `review_offers`), y eso gasta cuota de IA gratuita aunque el formulario no la use.

**Propuesta:**
- Medir cuántas cartas se envían tal cual, comparando la carta de `record_result` con la generada.
- Generar la carta cuando el agente la pide en `get_application`, o cuando el formulario la necesita.

### 7. `lastAdapted` se ensucia con opciones elegidas (impacto bajo, fácil)

`list_answer_templates` devuelve en `lastAdapted` la última respuesta con `origin: "ADAPTED"` de cada plantilla (`tools.ts`, línea ~184). El agente marcó como ADAPTED respuestas que eran solo una opción de un desplegable. Por eso hoy quedaron así:
- "Pretensión salarial" → "$25,000 - $30,000"
- "Nivel de inglés" → "Yes"
- "Disponibilidad para empezar" → "No"
- "¿Cómo te enteraste?" → "Other"
- "Años de experiencia como desarrollador" → "Yes"

Esos valores no sirven para "no contradecir lo que ya se envió", que es el objetivo del campo.

**Propuesta:**
- En el servidor, ignorar para `lastAdapted` las respuestas cortas (menos de 4 palabras o menos de 25 caracteres).
- En la skill, aclarar que elegir una opción de una lista según la plantilla cuenta como TEMPLATE, no como ADAPTED.

### 8. El cliente no vio el esquema nuevo del MCP (impacto bajo, importante saberlo)

Después de desplegar `b2d09ed`, que agregó `origin` a `record_result` y `mode` a `save_answer_template`, la sesión de Claude Code seguía viendo el esquema viejo de las herramientas. Las instrucciones del servidor también eran las viejas: faltaba la línea sobre `mode` y `origin`. Los campos nuevos se guardaron igual, porque el servidor valida con su propio zod, pero el agente no los veía documentados.

**Propuesta:** después de desplegar cambios del MCP, reconectar el servidor con `/mcp` en una terminal interactiva o abrir una sesión nueva. Se podría agregar una `version` en la respuesta de `get_candidate` para que la skill detecte la diferencia y avise.

### 9. `get_queue` mezcla lo que el agente no puede hacer (impacto bajo, fácil)

La cola ordena por puntaje, y las UNSUPPORTED (Bumeran, Computrabajo, Workday) ocupan los primeros lugares de cada tanda de 10. En la primera tanda de hoy, 7 de 10 no las podía completar el agente.

**Propuesta:** agregar el parámetro `applyMode` a `get_queue`, o excluir las UNSUPPORTED por defecto cuando el estado es APPROVED.

### 10. Portales que siempre terminan en NEEDS_USER (impacto bajo)

- **Indeed:** 6 ofertas en una sola tanda. Marcarlas como `EASY_APPLY_MANUAL` al ingresar, si el link de postular es de indeed.com o linkedin.com, para que el agente no las abra.
- **EmpleosIT:** CAPTCHA de imagen. Marcar la fuente como UNSUPPORTED.
- **JobLeads (appcast):** pide cuenta. Marcar como UNSUPPORTED.
- **ADN Recursos Humanos:** se postula por mail a cv@adnrh.com.ar, con "Ref. NNNNN" en el asunto. Se podría ofrecer un borrador (`mailto:` con asunto, cuerpo y link al CV) para que el usuario lo mande.

### 11. Ofertas cerradas (impacto bajo)

Powerprozesse estaba cerrada cuando se intentó postular. Para Greenhouse, Lever y Ashby, KeyWords ya lee sus APIs públicas. Una revisión diaria que marque como cerradas las ofertas aprobadas que ya no aparecen en la API evitaría intentos inútiles.

## Datos y plantillas que conviene corregir

- **Teléfono:** la plantilla dice `541135040982`, pero los formularios lo aceptaron como `+54 9 11 3504 0982`. Recruitee usa un selector de país y se tipea después del +54; Lever toma `+5491135040982` del CV. Conviene guardar `+54 9 11 3504 0982` con una nota sobre los selectores de país.
- **Sueldo anual:** varios formularios piden el sueldo anual o rangos, como Crewfare con "$25,000 - $30,000". Conviene agregar a la plantilla "Annual: USD 30,000" y una regla para cuando el valor cae justo en el borde de dos rangos.
- **Preguntas que salieron y no tienen plantilla.** Todas se respondieron desde el CV o preguntando al usuario:
  - "Are you currently an employee or contractor?" → se respondió Employee, deducido de IAF; el usuario no lo confirmó.
  - "Available to start immediately?" → No (preaviso de 15 a 30 días).
  - "What is your nationality?" → Argentine.
  - "Do you have previous experience in the payments industry?" → No.
  - "Have you heard about X before?" → solo lo sabe el usuario.
- **Plantillas nuevas guardadas en la sesión:** dirección postal, nombre legal, disponibilidad para entrevistas (lunes a viernes de 18 a 21, hora de Argentina) y experiencia trabajando en inglés (Remotasks).
- **Perfil de Get on Board:** el formulario de Get on Board trae ya cargados los textos de Experiencia y Estudios del perfil. Estaban desactualizados y se corrigieron (ES y EN). También se corrigieron el teléfono y la seniority (ahora Junior y Semi Senior) y se conectó GitHub. Si se suman portales con perfil propio, conviene una lista de control para revisar el perfil una sola vez.

## Notas por portal (para la skill)

| Portal | Qué pasó |
|---|---|
| Recruitee | Formularios cortos: datos, CV y 0 a 6 preguntas. El teléfono tiene selector de país. "All done!" puede tardar unos segundos. |
| Dover | Al tocar "Apply" se aceptan los términos de Dover. Una vez un radio no quedó marcado y hubo que volver a hacer clic. |
| Lever | El nombre completo va en un solo campo. A veces hay una casilla obligatoria de privacidad que el usuario tiene que aprobar. Algunas ciudades son autocompletadas: hay que elegir la sugerencia. |
| Greenhouse | La ciudad es autocompletada: hay que elegir la sugerencia o queda vacía. Las preguntas EEO se completaron con la plantilla. |
| Ashby | Sin campo de carta; la motivación va en "Why…?". |
| SmartRecruiters (oneclick-ui) | Los campos están en shadow DOM: se completan con clic y tipeo. El CV no se pudo adjuntar; se mandó el link al PDF en el mensaje, con el ok del usuario. |
| Get on Board | Pasos: Experiencia → Información básica (elegir "CV EN" o "CV ES") → Preguntas → Vista previa → Enviar. Algunas ofertas exigen GitHub conectado. |
| Himalayas | Ver el punto 4. |

## Segunda tanda (misma noche): qué se agregó

Se enviaron 8 más (en total, 24 en el día):
- Talent Sam ×2, por Recruitee;
- Sticker Mule y ElevenLabs, por Ashby;
- BC Tecnología, por Get on Board;
- Perena, por Dover;
- Carda Health, por Breezy HR;
- Teravision, por Greenhouse.

Se descartaron 18 y 3 pasaron a NEEDS_USER.

- **Jobicy pide iniciar sesión** para mostrar el link de la empresa. Se resolvió entrando directo al portal de empleos de la empresa (stickermule.com/careers, jobs.ashbyhq.com/elevenlabs). Conviene que KeyWords resuelva ese link al ingresar la oferta.
- **Formularios que prohíben IA:** Canonical exige declarar "use only my own words… the use of AI… will disqualify" y Tether pide no usar IA. Si el agente escribe las respuestas, esa declaración es falsa: pasan a NEEDS_USER para que el usuario las escriba. **Propuesta:** detectar estas frases en la descripción y marcar la oferta para que la escriba el usuario.
- **Evaluaciones previas:** Community Sports Partners (Workable) pide completar Culture Index y un juego de habilidades antes de postular. Van a NEEDS_USER con los links.
- **Video obligatorio:** en Tether, "Why Tether?" solo se puede responder con video.
- **Get on Board publica la seniority** ("Remoto (Senior)") aunque la API no la traiga. Dos ofertas de BC Tecnología pasaron como no senior y eran Senior con match del 41% al 45%. **Propuesta:** leer ese dato al ingresar.
- **El mismo puesto para otro país:** el link de Himalayas de Tether llevaba a la publicación para Nigeria, y la de KDCI era solo para Filipinas, con sueldo en PHP. Himalayas muestra "Argentina only" o "AR and BR only" cuando aplica: conviene guardar ese dato.
- **Breezy HR lee el CV y carga la experiencia solo, pero con errores:** dejó la empresa vacía, puso "Title Unknown" y pegó los proyectos como resumen de un puesto. Hay que revisarlo campo por campo. Además, cargar el teléfono implica aceptar SMS, así que se dejó vacío.
- **Himalayas tiene publicidad de Google:** un clic sobre "Apply now" cayó en un anuncio y abrió otro sitio. Es más seguro hacer clic en el botón del panel lateral, con una captura antes.
- **Ofertas repetidas en la misma tanda:** Canonical (Himalayas y Greenhouse), Teravision (Himalayas y Greenhouse), ElevenLabs (dos del mismo equipo) y Tether (tres publicaciones con la misma descripción). Esto refuerza el punto 3.
- **Escritura técnica en inglés:** Sticker Mule pidió un ejemplo de escritura técnica, y todo lo público del usuario (READMEs, PR #20) está en castellano. Conviene tener un texto técnico en inglés publicado, por ejemplo la descripción en inglés de un PR de KeyWords.

## Lo que funcionó bien y conviene mantener

- **Un "sí" por postulación con un resumen corto.** El usuario respondió rápido ("sí, enviala"). También funcionó juntar en el mismo mensaje las decisiones pendientes: descartes recomendados, casillas de privacidad y preguntas sin plantilla. Así una sola respuesta resolvía varias cosas ("sí, enviala y descartá las tres").
- **Plantillas con variantes e instrucciones,** como "Pick the project that…" o "Use the one in the language of the offer". La regla nueva de la skill evita pegar la instrucción en el formulario.
- **`writingGuide` y el modo ADAPT:** las respuestas abiertas salieron concretas, con proyectos reales (KeyWords, Bastardos DayZ) y sin fórmulas.
- **No inventar:** cuando faltaba un dato (Go, GORM, Shopify, la industria de pagos) se dijo de frente que no hay experiencia.
- **`origin` y `formUrl` en `record_result`:** quedó registrado de dónde salió cada respuesta y en qué ATS se completó.

## Costo y ritmo

- **Ritmo:** 16 enviadas en una tarde. Muy lejos de la meta de 30 a 40 por día. Gran parte del tiempo se fue en ofertas que terminaron descartadas, en el paso por Himalayas y en preguntar datos que faltaban.
- **Uso de contexto:** la sesión se compactó dos veces. Cada postulación lleva entre 10 y 25 llamadas a herramientas, porque los ATS cambian el DOM y obligan a releer la página.
- **Para bajar el costo:**
  - correr `/postular` con Sonnet, como pide la regla del usuario;
  - filtrar antes, con los puntos 1 a 3;
  - usar `find` en vez de `read_page` completo;
  - evitar capturas de pantalla;
  - completar varios campos por `browser_batch`.

## Por dónde empezar en la próxima conversación

1. Punto 2 (motivo de descarte en `review_offers`): es chico, da datos para todo lo demás y no necesita migración si se guarda en `notes`.
2. Punto 1 (filtros nuevos en `eligibility.ts`): tests primero, con los casos reales de la tabla de descartes.
3. Punto 9 (`applyMode` en `get_queue`) y punto 7 (`lastAdapted`): son cambios de pocas líneas en `src/lib/agent/tools.ts`.
4. Punto 3 (duplicados) y punto 4 (link de Himalayas): hay que investigar primero.

Recordatorios del flujo de trabajo del usuario:
- Las migraciones las corre el usuario: se preparan con dry-run.
- Producción se despliega desde `main`.
- El usuario abre los PR en github.com, sin `gh`; el título y la descripción se dejan en `.trae/documents/pr_*.md`.
- Hay que cortar los servidores de desarrollo que se levanten.
