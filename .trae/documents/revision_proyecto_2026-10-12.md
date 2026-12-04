# Revisión del proyecto KeyWords V2 — 2026-10-12

Rama revisada: `feature/linkedin-db-auth` (commit `35ea860`).

## Estado tras las correcciones (2026-10-12)

Las secciones 2 y 3 describen el código **tal como estaba en el commit `35ea860`**. Después se aplicaron correcciones en el working tree (sin commit). Verificado con `tsc`, `next build`, `pnpm audit` y pruebas sin sesión contra el servidor de desarrollo; los flujos con sesión iniciada no se probaron.

| Estado | Ítems |
|---|---|
| Corregido | S1, S3, S4, S5, S6, S7, S8, S9, S11, S12, S13 · M1 a M7, M9 a M15, M17, M19 |
| Corregido en parte | **S2**: de 8 críticas / 48 altas a 0 críticas / 2 altas; las 2 altas son `xlsx`, que no tiene versión corregida en npm. **S10**: límite por usuario sólo en `/api/parse-cv`; la cuota atómica y el tope de feedback cubren IA y ranking. **S14**: `excludeProviders` se valida contra la lista de proveedores, pero lo sigue eligiendo el cliente (lo necesita el botón "Reintentar"). **M8**: el duplicado por link ya se compara normalizado en el server; falta el `@@unique([profileId, link])` porque requiere una migración. |
| Sin cambios | M16 (tests y CI), M18 (score de proveedores en memoria). "Reintentar" sigue gastando un análisis (M5 sólo devuelve el cupo cuando la IA falla). Quedan 5 errores de lint `react-hooks/set-state-in-effect` en `StatsView.tsx` y `DesiredPositions.tsx`, previos a estos cambios. |

Si existe la posibilidad de que alguien haya usado S1 antes del arreglo, conviene rotar `NEXTAUTH_SECRET`: invalida todos los JWT ya emitidos, incluidos los que digan `ADMIN`.

## 1. Qué hace

**KeyWords** es un tracker de postulaciones laborales que extrae con IA las palabras clave de cada oferta y las compara contra el CV del usuario para mostrar qué le falta.

Stack: Next.js 16 (App Router, server actions) · React 19 · Prisma 5 + PostgreSQL · Auth.js v5 beta (sesión JWT) · Zustand · Tailwind v4.

### Flujo real implementado

| Paso | Qué pasa | Dónde |
|---|---|---|
| Acceso | Landing pública; login con Google. LinkedIn está configurado en el backend pero oculto en la UI. Al crear el usuario se crea su `Profile`. Si un login OAuth trae un email que ya existe, se vincula a ese usuario. | `src/auth.config.ts`, `src/auth.ts`, `src/app/login/page.tsx` |
| Protección de rutas | Un proxy (ex-middleware) exige sesión en todo salvo `/`, `/login`, `/api/auth/*`, y aplica roles por prefijo de ruta. | `src/proxy.ts`, `src/routes.config.ts` |
| CV | Se sube PDF/DOCX → el server extrae el texto (pdf2json / mammoth) y corre un pipeline **determinista** de keywords (normaliza, detecta frases, filtra stopwords y datos personales, canonicaliza). Se guarda CV + keywords; uno queda como "activo". | `src/app/api/parse-cv/route.ts`, `src/actions/cv-actions.ts` |
| Puestos deseados | Lista de hasta 10 títulos por perfil. | `src/actions/position-actions.ts` |
| Nueva postulación | Se pega link + texto de la oferta → server action que valida sesión, consume cuota (20 análisis/día, reset a medianoche AR, ADMIN ilimitado), arma el prompt y llama a un proveedor de IA. | `src/lib/ia/controller.ts`, `src/lib/quota.service.ts` |
| Selección de IA | 8 proveedores (Groq, Gemini, DeepSeek, OpenRouter, HuggingFace, Cerebras, Mistral, Cohere) + Ollama local como último recurso. Elección aleatoria ponderada por un score que sube/baja con aceptaciones, rechazos y errores; 5 min de cooldown ante fallo; hasta 5 reintentos. | `src/lib/ia/providerManager.ts`, `src/lib/ia/providers/factory.ts`, `src/lib/ia/client.ts` |
| Revisión | Overlay con puesto y keywords detectadas: **Aceptar** guarda; **No me convence** registra el rechazo y reintenta con otra IA. | `src/components/ApplicationReviewCard.tsx`, `src/app/api/feedback/route.ts` |
| Dashboard | Tabla de postulaciones (filtro, orden, estado, borrar) · Estadísticas (keywords "las que tenés / las que no", % de alineación, filtro por puesto) · import/export Excel. | `src/app/user/dashboard/page.tsx`, `src/components/StatsView.tsx`, `src/lib/excel.ts` |
| Admin | Hoy es un panel de debug: score y ping de proveedores, backup JSON, borrar los datos **del propio usuario**. | `src/app/admin/page.tsx` |

### Modelado pero sin uso en el código

- Economía (`Balance`, `CoinBucket`, `TokenLedger`, `UsageLog`, `PaymentTransaction`) y `Quest`/`UserQuest`. Existe `consumeCredits` en `src/lib/economy/economy.service.ts` pero nadie lo llama.
- Diccionario canónico de puestos (`Sector`, `CanonicalPosition`, `PositionAlias`), `MappingSuggestion`, `KeywordAlias`, `Keyword.isApproved`.
- Roles `RECRUITER` y `BUSINESS`: existen en el enum y en el proxy, sin pantallas.

## 2. Mejoras sencillas

### Bugs de comportamiento (arreglo corto)

| # | Problema | Dónde | Arreglo |
|---|---|---|---|
| M1 | **Los mensajes de error de server actions no llegan al cliente en producción.** Next reemplaza el `message` de los errores lanzados por uno genérico, así que el parseo de `QUOTA_EXCEEDED:…`, `Duplicate link` y `AI_SERVICE_UNAVAILABLE` sólo funciona en `next dev`. En prod siempre mostrará "Error al procesar la oferta". | `src/app/user/add-job/page.tsx:130-156`, `src/lib/ia/controller.ts:37-41` | Devolver `{ ok: false, code, … }` en vez de `throw`. Confirmar con `next build && next start`. |
| M2 | La página de error de OAuth no se ve: no es ruta pública (el proxy compara por igualdad exacta) y además `searchParams` es una Promise en Next 16, así que `reason` siempre es `undefined`. | `src/proxy.ts:19-21`, `src/app/login/oauth-error/page.tsx:10-11` | Agregarla a `publicRoutes` y hacer `await searchParams`. |
| M3 | "Volver al Inicio" en acceso denegado apunta a `/user`, que no tiene página → 404. Igual `DEFAULT_LOGIN_REDIRECT`. | `src/app/unauthorized/page.tsx:13`, `src/routes.config.ts:30` | Apuntar a `/user/dashboard`. |
| M4 | El link "(Admin)" se muestra a todos los usuarios logueados. | `src/components/Navbar.tsx:61` | Mostrarlo sólo si `session.user.role === "ADMIN"`. |
| M5 | La cuota se descuenta antes de llamar a la IA y no se devuelve si la IA falla; cada "Reintentar" gasta otro análisis. | `src/lib/ia/controller.ts:32` | Descontar tras el éxito, o reembolsar en el `catch`. |
| M6 | Borrar postulación no pide confirmación, no espera el resultado y muestra éxito aunque falle. | `src/components/ApplicationsTable.tsx:60-63` | `confirm` + `await` + `try/catch`. |
| M7 | `getMyQuotaStatus()` se llama dos veces en cada montaje. | `src/app/user/add-job/page.tsx:41,47` | Dejar una sola llamada. |
| M8 | Chequeo de link duplicado inconsistente: el cliente normaliza (trim + minúsculas), el server compara exacto, y no hay restricción en DB. | `src/actions/application-actions.ts:38-46` | Normalizar en el server y agregar `@@unique([profileId, link])`. |
| M9 | El import de Excel no espera `addCv` y crea las postulaciones de a una (N server actions). | `src/components/LoadSaveDropzone.tsx:48-69` | `await` + una acción batch. |
| M10 | Bug latente en economía: se crean varias filas de `TokenLedger` con el mismo `(referenceType, referenceId)` pero el schema lo declara único → la transacción fallará en cuanto un consumo toque 2+ buckets o monedas+gemas. | `src/lib/economy/economy.service.ts:148-181`, `prisma/schema.prisma:432` | Arreglar antes de conectar la economía (referenceId por fila, o quitar el unique). |

### Limpieza y mantenibilidad

- **M11 — Código muerto:** `src/app/home/page.tsx` (componente vacío), `src/lib/ia/helpers/localFallback.ts`, las opciones `mcpUrl` / `model` / `timeoutMs` / `candidatePositions` que nadie lee (`src/lib/ia/controller.ts:15-22`), y las dependencias `recharts` y `@radix-ui/react-checkbox` (0 imports).
- **M12 — Duplicación:** `createProvider` y `getAiProvider` repiten la misma tabla de proveedores (`src/lib/ia/providers/factory.ts`).
- **M13 — Dato personal hardcodeado:** `'sergio'` dentro de `STOPWORDS` (`src/app/api/parse-cv/route.ts:13`).
- **M14 — Tipado:** varios `any` evitables en las actions (`(app: any)`, `tx: any`); Prisma ya provee los tipos.
- **M15 — README y env desactualizados:** menciona OpenAI y `AUTH_SECRET` (el `.env` usa `NEXTAUTH_SECRET`), propone `prisma db push` cuando el repo usa migraciones, y no documenta Google/LinkedIn ni los 8 proveedores. `.env.example` existe pero queda ignorado por `.env*` (`.gitignore:34`) → agregar `!.env.example`. `ADMIN_PASSWORD` está en `.env` y el código no lo usa.
- **M16 — Sin tests ni CI.** El pipeline de keywords de `parse-cv` y `quota.service` son lógica pura, ideales para empezar con vitest.
- **M17 — Assets públicos tras login:** el `matcher` del proxy no excluye los `.svg` de `/public`, así que un visitante anónimo recibe redirect a login al pedirlos (`src/proxy.ts:75`).
- **M18 — Estado en memoria:** score y cooldown de proveedores viven en un singleton; en serverless o multi-instancia no se comparten y el cooldown se pierde en cada reinicio (`src/lib/ia/providerManager.ts`).
- **M19 — Detalles:** `HTTP-Referer: http://localhost:3000` hardcodeado (`src/lib/ia/providers/openrouter.ts:16`); `eslint-config-next` 16.0.4 vs `next` 16.1.3.

## 3. Fallas de seguridad

Orden sugerido de arreglo: **S1 → S2 → S3 → S4**, luego el resto.

### 🔴 Alta

**S1 — Cualquier usuario puede auto-asignarse el rol ADMIN.**
`src/auth.config.ts:40-42`: cuando `trigger === "update"`, el callback `jwt` copia `session.user.role` al token. Ese `session` es lo que manda el cliente al endpoint de actualización de sesión de Auth.js (lo mismo que hace `useSession().update()`); verifiqué en `@auth/core/lib/actions/session.js:30-31` que llega sin filtrar. Un usuario logueado envía `role: "ADMIN"` y su JWT queda como admin.
- *Impacto hoy:* entra a `/admin` y a cualquier ruta que el proxy proteja por rol. La cuota **no** se saltea, porque `quota.service` lee el rol de la DB. Pasa a ser crítico apenas `/admin` tenga funciones reales.
- *Arreglo:* eliminar ese bloque. Si hace falta refrescar el rol, releerlo de la DB dentro del callback, nunca del cliente.

**S2 — Dependencias con vulnerabilidades conocidas.**
`pnpm audit --prod` hoy: **8 críticas, 48 altas, 30 moderadas, 5 bajas**. Las que afectan directo a esta app:

| Paquete | Instalado | Lo más relevante | Subir a |
|---|---|---|---|
| `next` | 16.1.3 | 2 críticas de RCE sin autenticación (GHSA-p293-qw3h-jr36 en servidores Windows; GHSA-2xp9-vwfh-vxw4 en Image Optimization) · 4 bypass de Middleware/Proxy (GHSA-492v-c6pp-mqqv, GHSA-267c-6grr-h53f, GHSA-26hh-7cqf-hhc6, GHSA-6gpp-xcg3-4w24) · bypass de CSRF en server actions (GHSA-mq59-m269-xvcx) · varios DoS | `>= 16.3.8` |
| `next-auth` / `@auth/core` | beta.30 / 0.41.0-0.41.1 | GHSA-8fpg-xm3f-6cx3: los chequeos de auth "por existencia" pueden fallar abiertos — es exactamente el patrón de `src/proxy.ts:13` (`!!req.auth`) · GHSA-7rqj-j65f-68wh · GHSA-x445-f3h2-j279 | `>= 5.0.0-beta.32` / `>= 0.41.3` |
| `xlsx` | 0.18.5 | Prototype pollution (GHSA-4r6h-8v6p-xvw6) y ReDoS (GHSA-5pgg-2g8v-p4x9). **No hay versión corregida en npm.** | Instalar desde el CDN de SheetJS (≥ 0.20.2) o migrar a `exceljs` |
| `mammoth` → `@xmldom/xmldom`, `underscore` | 1.11.0 | DoS al parsear DOCX subidos por usuarios en el server | Actualizar `mammoth` o `pnpm.overrides` |
| `cohere-ai` → `convict`, `fast-xml-parser`, `form-data` | 7.20.0 | 2 críticas de prototype pollution (transitivas) | Actualizar `cohere-ai` |
| `@mistralai/mistralai` → `ws` | 1.15.1 | DoS por agotamiento de memoria | Actualizar |

Las severidades son las del advisory DB; no verifiqué la explotabilidad de cada una en esta app. Los bypass de proxy importan especialmente por S3.

**S3 — Las API routes no validan sesión ni rol por sí mismas; dependen 100% del proxy.**
- `src/app/api/admin/ping/route.ts`: pese al nombre **no exige ADMIN** — `protectedRoutes` matchea `/admin`, no `/api/admin`. Cualquier usuario logueado puede disparar llamadas reales a los 9 proveedores, sin pasar por la cuota (quema rate limits y créditos de tus API keys). Además devuelve al cliente el mensaje de error crudo del SDK (línea 25).
- `src/app/api/debug/providers/route.ts`: expone el estado interno de proveedores a cualquier usuario logueado.
- `src/app/api/parse-cv/route.ts`: sin `auth()` en el handler, sin límite de tamaño de archivo (línea 306), valida sólo por extensión (línea 308) y devuelve `details: error.message` (línea 336). Parsear PDFs/DOCX arbitrarios sin tope es un vector de DoS de memoria/CPU.
- *Arreglo:* `auth()` + chequeo de rol dentro de cada handler; rechazar por `file.size` (p. ej. 5 MB) antes de leer el buffer; no devolver mensajes internos.

### 🟠 Media

**S4 — La cuota diaria se puede eludir con requests en paralelo.**
`src/lib/quota.service.ts:27-76` lee el contador, compara y después escribe `currentUsed + 1`. No es atómico (aunque el comentario diga que sí): N requests simultáneos leen el mismo valor y pasan todos. Es el único freno al gasto de IA.
- *Arreglo:* `updateMany` condicional (`where: { id, dailyAnalysesUsed: { lt: limit } }`, `data: { dailyAnalysesUsed: { increment: 1 } }`) y exigir `count === 1`; resolver el reset de día en la misma operación.

**S5 — Server actions sin validación ni límites de entrada.**
- `jobDescription` sin tope de largo: va entero al LLM (costo) y a la DB (`src/lib/ia/controller.ts:45`).
- `text`, `keywords[]`, `detectedWords[]`, `newTitles[]` sin tope de cantidad ni largo. El máximo de 10 puestos sólo existe en la UI (`src/components/DesiredPositions.tsx:82`).
- **Contaminación del diccionario global:** `Keyword` es una tabla compartida entre todos los usuarios y se escribe con `connectOrCreate` usando strings arbitrarios del cliente (`src/actions/cv-actions.ts:29-36`, `src/actions/application-actions.ts:84-91`). `isApproved` no se consulta en ningún lado.
- `link` se guarda sin validar esquema y se usa como `href` (`src/components/ApplicationsTable.tsx:132,322`, `src/app/admin/page.tsx:335`). React 19 bloquea `javascript:`, así que hoy no es XSS explotable, pero conviene exigir `http(s)://` en el server (también entra por el import de Excel).
- *Arreglo:* esquemas zod con `.max()` en cada action.

**S6 — `/api/feedback` permite manipular el ranking global de proveedores.**
`src/app/api/feedback/route.ts:30-36`: cualquier usuario puede enviar `reject` en loop y hundir el score de un proveedor para todos (o inflarlo con `accept`), sin relación con una generación real y sin rate limit. `providerId` es libre: crea entradas ilimitadas en el `Map` en memoria (`src/lib/ia/providerManager.ts:82`) y filas basura en `ProviderStats`. La respuesta incluye las stats globales.
- *Arreglo:* whitelist de `providerId`, atar el feedback a una generación real, rate limit.

**S7 — Vinculación automática de cuentas por email sin exigir email verificado.**
`src/auth.ts:43-70` vincula un login OAuth nuevo a un usuario existente con sólo coincidir el email. Si un proveedor entrega un email no verificado, es toma de cuenta. Con Google el riesgo es bajo; LinkedIn OIDC expone `email_verified` y hay que exigirlo antes de vincular (relevante justo para esta rama).

**S8 — Logs con datos personales y de sesión.**
`src/auth.config.ts:27-60` vuelca con `JSON.stringify` el usuario, el JWT decodificado y la sesión en cada request; `src/proxy.ts:47-66` loguea ruta y rol. En producción quedan emails, nombres e ids en los logs de la plataforma.
- *Arreglo:* eliminarlos o condicionarlos a `NODE_ENV !== "production"`.

### 🟡 Baja

- **S9 — Sin headers de seguridad** en `next.config.ts` (CSP, `frame-ancestors`, `X-Content-Type-Options`, `Referrer-Policy`, HSTS).
- **S10 — Sin rate limiting** en ningún endpoint ni server action.
- **S11 — Autorización por rol sólo en el proxy y por `startsWith`** (`src/proxy.ts:39-41`: `/user` también matchea `/users…`). Las server actions verifican sesión pero no rol. Hoy es coherente porque todas operan sobre datos propios; cualquier acción de admin futura debe verificar el rol en el server, leyéndolo de la DB.
- **S12 — Funciones internas con `userId` como parámetro en un archivo `"use server"`** (`src/lib/quota.service.ts:1,24,84`). Verifiqué en `.next/server/server-reference-manifest.json` que Next hoy **no** las expone (sólo `getMyQuotaStatus`), pero bastaría importarlas desde un componente cliente para que sean endpoints públicos con IDOR. *Arreglo:* quitar `"use server"`, usar `import "server-only"`, y mover `getMyQuotaStatus` a `src/actions/`.
- **S13 — Prompt injection:** el texto de la oferta se interpola directo en el prompt (`src/lib/ia/helpers/buildPrompt.ts:26,62`). Impacto acotado (la salida se valida como JSON y afecta sólo al propio usuario), pero `validateAiResponse` no limita largo ni cantidad de keywords y éstas terminan en el diccionario global (ver S5).
- **S14 — `excludeProviders` lo controla el cliente** (`src/lib/ia/controller.ts:21`): permite forzar qué proveedor se usa, incluido el fallback a Ollama.

### ✅ Lo que está bien

- **Secretos:** `.env` está ignorado y nunca fue commiteado (revisé el historial de todas las ramas); no hay keys hardcodeadas en el repo. Las API keys sólo se usan del lado server.
- **Ownership:** borrar/actualizar postulaciones y CVs verifica que pertenezcan al perfil de la sesión (`src/actions/application-actions.ts:161-167,209-215`, `src/actions/cv-actions.ts:88-94,137`).
- **Inyección:** no hay SQL crudo ni `dangerouslySetInnerHTML`; todo pasa por Prisma.
- **Validación de `status`** contra whitelist en el server (`src/actions/application-actions.ts:199`).
