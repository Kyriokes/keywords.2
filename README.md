# 🚀 KeyWords - Inteligencia Artificial para Búsqueda Laboral y Reclutamiento

> **"Transformando la búsqueda de empleo: de un juego de azar a una estrategia basada en datos."**

## 📖 Resumen Ejecutivo
**KeyWords** es una plataforma de próxima generación impulsada por Inteligencia Artificial diseñada para optimizar el proceso de postulación a empleos. Aprovechando el poder de los Modelos de Lenguaje Grande (LLMs) y la extracción inteligente de palabras clave, cierra la brecha semántica entre el CV de un candidato y la descripción del puesto. La plataforma proporciona métricas accionables, seguimiento de postulaciones y optimización de perfiles para maximizar la tasa de éxito de los candidatos (Hunters), al mismo tiempo que ofrece herramientas robustas para Reclutadores y Empresas.

## ✨ Propuesta de Valor
- **Para Candidatos (Hunters):** Deja de enviar CVs genéricos. Entiende exactamente qué habilidades te faltan para los roles que deseas y haz un seguimiento sistemático de tus postulaciones.
- **Para Reclutadores:** Analiza y compara instantáneamente CVs contra las descripciones de puestos mediante análisis semántico de IA, ahorrando horas de filtrado manual.
- **Para Empresas:** Gestiona los flujos de reclutamiento con insights basados en datos y ranking de candidatos asistido por IA.

## 🎯 Funcionalidades Principales

### 1. Análisis Inteligente de CVs y Postulaciones
- **Soporte Multiformato:** Extracción de texto sin fricciones desde documentos PDF y Word.
- **Extracción Semántica de Palabras Clave:** Impulsado por LLMs (Groq, Gemini, DeepSeek, OpenRouter, HuggingFace, Cerebras, Mistral, Cohere y Ollama local) para identificar habilidades técnicas (hard skills), habilidades blandas (soft skills) y tecnologías.
- **Diccionario Canónico:** Un diccionario de inteligencia centralizado que entiende que "React.js", "ReactJS" y "React" son la misma habilidad, permitiendo un análisis de brechas (gap analysis) preciso.

### 2. Seguimiento de Postulaciones (ATS para Candidatos)
- **Panel de Control Centralizado (Dashboard):** Rastrea todas las postulaciones, sus estados y fechas en un solo lugar seguro.
- **Agrupación por Posición:** Agrupa postulaciones por el rol deseado (ej. "Desarrollador Frontend", "Científico de Datos").
- **Historial Inmutable:** Mantiene un registro exacto del título y la descripción original del trabajo en el momento de la postulación.
- **Historial de Estados:** Guarda por qué estados pasó cada postulación y cuándo, así una entrevista que terminó en rechazo sigue contando.
- **Búsqueda Diaria de Ofertas:** Revisa los portales que marques (entre ellos Bumeran y ZonaJobs) y las empresas que sigas en Greenhouse, Lever, Ashby, Workable, SmartRecruiters y HiringRoom, que se pueden buscar por nombre. Al cargar a mano una oferta que no había traído, explica por qué.
- **Para Seguir:** Dice a qué empresas conviene escribirles hoy, cuáles esperan y cuáles ya no vale la pena insistir. Prepara el borrador del mensaje con IA; lo mandás vos y acá queda anotado.
- **Respuestas de las Empresas:** Pegás el mail y reconoce si es un rechazo, una entrevista, una oferta o un pedido, y de qué postulación. En la web el mail no sale del navegador: se guarda un resumen corto que confirmás, no el mail.
- **Entrevistas y Contactos:** Carga la entrevista a mano o desde una invitación `.ics`, con la zona horaria de la empresa, y la agrega a tu calendario. También guarda con quién hablaste en cada una.
- **Herramientas para Claude:** Por el servidor MCP, Claude ve a quién escribirle (`get_follow_ups`), busca una postulación (`find_application`), reconoce una respuesta (`match_reply`) y, con tu confirmación, anota mensajes (`record_follow_up`), respuestas (`record_reply`) y entrevistas (`save_interview`). No manda mails.

### 3. Análisis de Match con IA
- **Análisis de Brechas (Gap Analysis):** Compara el CV procesado contra la descripción del trabajo para identificar palabras clave y habilidades faltantes.
- **Agnóstico de Proveedor:** Alterna fácilmente entre diferentes modelos de IA para encontrar el analizador más rentable o preciso.
- **Métricas de Proveedores:** Monitorea el rendimiento, la velocidad de generación y la tasa de aceptación de diferentes modelos de IA.

### 4. Gestión Robusta de Identidad y Perfiles
- **Control de Acceso Basado en Roles (RBAC):** Experiencias distintas diseñadas para los roles `ADMIN`, `HUNTER`, `RECRUITER` y `BUSINESS`.
- **Separación de Responsabilidades:** Entidades `Profile` (Perfil) independientes de las identidades `User` (Usuario) para garantizar la privacidad de los datos, el cumplimiento normativo y una lógica de negocio flexible.

## 🏗️ Arquitectura Funcional y Modelo de Datos

El sistema está construido sobre un modelo de datos relacional robusto y altamente escalable utilizando PostgreSQL y Prisma ORM:

- **Módulo de Identidad:** `User`, `Account`, `Session` (Integración con Auth.js).
- **Módulo Core:** `Profile`, `CV`, `JobApplication`, `Position`.
  - Un *Profile* actúa como la identidad profesional, poseyendo múltiples *CVs* y *JobApplications*.
  - Una *JobApplication* enlaza un *CV* específico a una *Position* y almacena la descripción analizada del trabajo.
- **Módulo de Inteligencia:** `Keyword`, `KeywordAlias`, `CVKeyword`, `JobApplicationKeyword`.
  - Las relaciones N:M permiten responder consultas complejas como: *"Muéstrame todos los CVs que tengan 'React' y 'TypeScript' para posiciones 'Frontend'."*
- **Módulo de Métricas:** `ProviderStats` para monitorear el uso y la eficiencia de la IA.

## 🛠️ Stack Tecnológico (Visión Estratégica)

- **Frontend:** Next.js 16 (App Router), React 19, Tailwind CSS v4, Framer Motion (para fluidez en la experiencia de usuario).
- **Gestión de Estado:** Zustand (para un estado global ligero y predecible).
- **Backend/API:** Server Actions & Route Handlers de Next.js para comunicación fluida cliente-servidor.
- **Base de Datos:** PostgreSQL gestionado a través de Prisma ORM.
- **Autenticación:** Auth.js (NextAuth v5 beta) para inicio de sesión seguro con OAuth (Google; LinkedIn configurado pero oculto en la UI). La sesión es un JWT en una cookie: vence a los 7 días sin uso y se renueva con el uso; el rol se relee de la base cada pocos minutos y la sesión se corta si el usuario se borra. No hay revocación de una sesión puntual: cerrar sesión borra la cookie de ese navegador, pero una copia sigue valiendo hasta que vence (revocarla pediría guardar sesiones en el servidor o una versión de sesión en `User`).
- **Integración de IA:** Patrón de Controlador de IA Unificado con selección ponderada entre Groq, Gemini, DeepSeek, OpenRouter, HuggingFace, Cerebras, Mistral y Cohere, y Ollama (IA Local) como último recurso.
- **Procesamiento de Archivos:** `pdf2json` y `mammoth` para el análisis robusto de documentos en el servidor.

## 🚀 Guía de Inicio (Para Desarrolladores)

### Prerrequisitos
- Node.js (v20.9+) y pnpm
- Base de datos PostgreSQL
- Credenciales OAuth de Google (Client ID y Client Secret)
- Claves de API (API Keys) para los proveedores de IA deseados (Groq, Gemini, etc.), u Ollama corriendo en local

### 1. Clonar e Instalar
```bash
git clone <repository-url>
cd KeyWords/V2
pnpm install
```

### 2. Configuración de Entorno
Copia `.env.example` a `.env` en el directorio raíz y completa los valores:
```bash
cp .env.example .env
```
Son obligatorias `DATABASE_URL`, `NEXTAUTH_SECRET`, `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`. De los proveedores de IA alcanza con configurar uno.

### 3. Configuración de Base de Datos
Aplica las migraciones a tu base de datos y genera el Prisma Client:
```bash
pnpm exec prisma migrate deploy
pnpm exec prisma generate
```

### 4. Ejecutar la Aplicación
Inicia el servidor de desarrollo:
```bash
pnpm dev
```
Navega a [http://localhost:3000](http://localhost:3000) para acceder a la plataforma.

### 5. Diccionario de keywords y de roles
Las keywords de CVs y ofertas pasan por un mismo diccionario, que une las variantes de un término ("React.js", "ReactJS" y "React" son una sola habilidad) y les asigna una categoría. Lo que el diccionario no conoce se guarda como "sin verificar" y aparece en `/admin` para aprobarlo, fusionarlo con una entrada existente o bloquearlo.

Los títulos de las ofertas pasan por un diccionario de roles: "React Engineer Semi Senior" y "Desarrollador/a Frontend Sr" son el mismo rol (Frontend Developer), con su seniority aparte. El clasificador busca una frase de rol dentro del título y, si no la hay, una tecnología que lo delate; lo que no reconoce queda en `/admin` → Puestos para asignarlo a un rol.

Las semillas están en `prisma/dictionary`: `tech.json` (tecnologías, herramientas y metodologías de IT, con alias en español e inglés) y `roles.json` (roles de IT). Para cargarlas:
```bash
pnpm dictionary:seed           # simulación: informa, no escribe
pnpm dictionary:seed --apply   # aplica los cambios
```
Se puede correr todas las veces que haga falta: no pisa lo que ya editó un admin. No vuelve a aprobar lo que un admin desaprobó ni toca lo que bloqueó, y no cambia la escritura exacta de un alias que ya existe (si difiere de `tech.json`, lo informa como conflicto). Un alias de la semilla que un admin borró a mano sí se vuelve a crear: si no tiene que volver, sacalo también de `tech.json`.

Si la base tiene datos anteriores al diccionario, este script los estandariza: fusiona variantes de keywords, recalcula las keywords de cada CV desde su texto, borra las que quedan sin uso y le asigna un rol a cada postulación. En simulación informa qué porcentaje de los títulos queda clasificado:
```bash
pnpm dictionary:backfill           # simulación: informa, no escribe
pnpm dictionary:backfill --apply   # aplica los cambios
```
Ambos scripts muestran a qué base apuntan (host y nombre, sin credenciales) antes de hacer nada, y sin `--apply` solo simulan. Para probarlos en otra base (por ejemplo, una branch de Neon), definí `DATABASE_URL` en la terminal antes de correrlos. Si la base no es local, `--apply` no alcanza: hay que nombrarla con `--target=<host>/<base>`, tal como aparece en la línea "Base:", para que escribir ahí sea a propósito:
```bash
pnpm dictionary:seed --apply --target=<host>/<base>
```
Con una conexión por socket unix (`?host=/ruta/del/socket` en `DATABASE_URL`) la línea "Base:" muestra `socket:<ruta>/<base>`, y eso es lo que va en `--target`: un socket puede ser un proxy hacia otra base, así que nunca cuenta como local.

### 6. Tests
```bash
pnpm test
```

### 7. Estadísticas de la búsqueda
- Cada búsqueda real (cron, "Buscar ahora" o `search_now`) guarda una fila en `SearchRun` y cada oferta que llegó, haya entrado o no a la cola, una en `IngestedOffer` con su decisión y su motivo.
- Se ven en `/user/stats` ("Portales y resultados") y desde Claude con la herramienta `get_search_stats`.
- Las ofertas que no se vuelven a ver en 90 días se borran. Las búsquedas de más de 90 días también, y de cada perfil se guardan como mucho las últimas 500.
- Una búsqueda automática que se corta por tiempo o falla también queda guardada, sin ofertas y con lo que pasó.
- Cuando la corrida diaria terminó de buscar para todos los perfiles, en el tiempo que le queda pregunta a Greenhouse, Lever, Workable y SmartRecruiters si las ofertas por aprobar y aprobadas siguen publicadas, se siga o no a la empresa. Descarta las que faltan dos veces con 12 horas o más de diferencia, y las suma al resumen de la búsqueda. Ante la duda no cierra nada. "Buscar ahora" y `search_now` no hacen esta revisión.

### 8. Match por requisitos (opcional, apagado)
El match con el CV cuenta igual todas las tecnologías que nombra el aviso. Con `MATCH_BY_REQUIREMENTS=1` mira primero lo que el aviso exige: si reconoce 3 obligatorias o más, es el porcentaje de esas que están en el CV, y las deseables no restan. Con menos, o si el aviso no separa secciones, sigue contando todas. Con cualquier otro valor o sin la variable, nada cambia.

Antes de encenderlo, mirá qué cambiaría con tus últimas 300 ofertas guardadas. El script solo lee. Para que mire tus ofertas de verdad, el `DATABASE_URL` de `.env` tiene que apuntar a la base de producción; con la local compara lo que haya ahí.

En Linux o macOS:
```bash
EMAIL=<el email de tu cuenta> npx tsx --env-file=.env scripts/compare-match.ts
```
En Windows, con PowerShell:
```powershell
$env:EMAIL="<el email de tu cuenta>"; npx tsx --env-file=.env scripts/compare-match.ts
```
- En lugar de `EMAIL` se puede pasar `PROFILE_ID`; si están los dos, vale `PROFILE_ID`.
- Debajo de cada cambio grande dice qué tecnologías leyó como obligatorias y cuáles como deseables: si alguna está mal, ese número no sirve.
- Encendido, el match mínimo para entrar a la cola usa el número nuevo. Para aprobar sola una oferta tienen que llegar al mínimo los dos, el nuevo y el de siempre.
- Vale para todos los usuarios y para las ofertas que entren desde ese momento: el match ya guardado no se recalcula.
- La nota de cada oferta nueva separa "falta" (lo obligatorio), "deseable" y "también nombra" (lo que el aviso menciona sin dejar claro si lo exige), esté encendido o no. Si el aviso no separa nada, "falta" lista todo, como siempre.
- Entre alternativas ("React o Vue") cuentan todas: tener una sola no alcanza para el 100%.

## 📦 Publicar esta versión
El build (`prisma generate && next build`) no aplica migraciones, y esta versión trae tres: `20261223120000_application_event` (la tabla `ApplicationEvent`), `20261224120000_interview_and_contact` (las tablas `Interview` y `Contact`; además completa la fecha de envío que les falta a postulaciones viejas) y `20261225120000_job_application_link_check` (dos fechas vacías en `JobApplication`, para saber si una oferta sigue publicada). Con el código nuevo y sin la primera fallan la carga de ofertas, los cambios de estado, la búsqueda diaria y las estadísticas; sin la segunda falla la cola de postulaciones, con "Para seguir", y no se puede guardar texto nuevo, porque el espacio de la cuenta también cuenta esas tablas; sin la tercera no se puede cargar ninguna oferta (ni a mano, ni desde el agente, ni en la búsqueda, que se corta con la primera que quiere guardar) y el agente no puede leer una oferta ni registrar su resultado. Por eso **las migraciones van antes del deploy**. Las tres solo agregan y completan vacíos, así que el código anterior sigue andando con ellas aplicadas.

La fecha de envío que se completa es la de carga de cada postulación, igual que en las nuevas, y solo en las que figuran como enviadas, en entrevista o rechazadas. Las estadísticas no cambian. En la pantalla, las viejas pasan a verse en "Enviadas" y en "Para seguir": las que no tienen movimiento desde hace más de un mes, entre las frías, y las de más de 60 días sin movimiento se pueden cerrar juntas.

Con `DATABASE_URL` apuntando a producción:

1. Mirá en qué estado está la base:
   ```bash
   pnpm exec prisma migrate status
   ```
2. Aplicá las migraciones:
   ```bash
   pnpm exec prisma migrate deploy
   ```
3. Publicá el código.
4. Corré una vez más el SQL de la primera, que se puede repetir: completa el historial de los estados que cambiaron entre el paso 2 y el 3. Las otras dos no hace falta repetirlas: el código anterior ya guarda la fecha de envío de las nuevas, y las fechas de la tercera las completa la búsqueda diaria.
   ```bash
   pnpm exec prisma db execute --file prisma/migrations/20261223120000_application_event/migration.sql --schema prisma/schema.prisma
   ```

Si la base de producción se creó con `prisma db push` (sin historial de migraciones), `migrate deploy` se niega a correr. En ese caso, en lugar del paso 2:
```bash
pnpm exec prisma db execute --file prisma/migrations/20261223120000_application_event/migration.sql --schema prisma/schema.prisma
pnpm exec prisma migrate resolve --applied 20261223120000_application_event
pnpm exec prisma db execute --file prisma/migrations/20261224120000_interview_and_contact/migration.sql --schema prisma/schema.prisma
pnpm exec prisma migrate resolve --applied 20261224120000_interview_and_contact
pnpm exec prisma db execute --file prisma/migrations/20261225120000_job_application_link_check/migration.sql --schema prisma/schema.prisma
pnpm exec prisma migrate resolve --applied 20261225120000_job_application_link_check
```
Eso anota como aplicadas solo esas tres migraciones. No corras `migrate deploy` en esa base hasta haber marcado también las anteriores (con `migrate resolve --applied`, después de confirmar que el esquema ya las tiene): intentaría aplicarlas de cero y fallaría.

## 🗺️ Roadmap y Visión Futura
- **Fase 1:** Seguimiento core de candidatos, análisis de CVs y análisis de brechas (Actual).
- **Fase 2:** Generación avanzada de Cartas de Presentación (Cover Letters) con IA adaptadas a descripciones de trabajo específicas.
- **Fase 3:** Panel para reclutadores para análisis masivo de CVs y ranking automatizado de candidatos.
- **Fase 4:** Extensión de navegador para importar descripciones de trabajo con un clic desde LinkedIn, Indeed y Glassdoor.

## 📚 Atribuciones
La semilla del diccionario incluye información de la base de datos O*NET 31.0 del U.S. Department of Labor, Employment and Training Administration (USDOL/ETA), usada bajo la licencia CC BY 4.0. O*NET® es una marca registrada de USDOL/ETA. Este proyecto modificó parte de esa información; USDOL/ETA no aprobó, avaló ni probó esas modificaciones.

---
*Diseñado y construido con ❤️ por el equipo de KeyWords. Elevando carreras profesionales a través de los datos.*
