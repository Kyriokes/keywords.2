# Revisión de portales y sitios de empleo — 20/10/2026

Revisé los 19 sitios que pasaste. Para cada uno: qué es, si KeyWords podría leerlo solo (API o HTML) o hace falta navegador, qué había hoy para tu perfil (Trainee/Junior/SSR, Full Stack / Backend / Frontend, remoto desde Argentina o híbrido CABA/GBA) y cómo se postula.

Las ofertas que encajan ya están en la cola de KeyWords en estado READY (24 cargadas). Se aprueban con `/postular`.

## Resumen por sitio

| Sitio | Qué es | ¿KeyWords lo puede leer solo? | Qué había hoy para vos | Cómo se postula |
|---|---|---|---|---|
| jobs.lever.co/bluelightconsulting | Consultora de EE.UU., board de Lever | Sí (ya existe `lever:bluelightconsulting`), pero 715 avisos son ~12 roles clonados en 100+ ciudades: hay que deduplicar por título | React Engineer (3+ años, pide título universitario); el resto es Laravel o Senior Python | Formulario Lever (Claude lo completa) |
| amazon.jobs/es | Careers de Amazon | Sí: `search.json?normalized_country_code[]=ARG` | 9 puestos en Argentina, todos Solutions Architect o comerciales | Cuenta Amazon |
| accenture.com/ar-es/careers | Careers de Accenture | No: app JS, solo navegador | 52 resultados para "desarrollador"; 2 encajan (Full Stack Engineer Specialist Early Career; Fullstack Node.js Mid-Level) | Workday con cuenta (vos) |
| adnrh.com.ar | Consultora de RR.HH. (WordPress) | Sí: `admin-ajax.php?action=job_manager_get_listings` (5 páginas, ~230 avisos, pocos IT) | Ref. 21285 Semi-Senior Full Stack Remoto (muy buen encaje); Ref. 21522 Fullstack híbrido (pide Java) | Mail a cv@adnrh.com.ar con la referencia |
| randstad.com.ar/trabajos | Consultora | Sí (HTML), pero `s-tecnologia-informatica` tiene 9 avisos | Nada junior ni SSR | Cuenta Randstad |
| candidato.ar.computrabajo.com | Tu home de candidato en Computrabajo | La búsqueda pública `ar.computrabajo.com/trabajo-de-<q>` es HTML limpio: **la fuente local más rica** | 6 cargadas (Ecosistemas .NET Jr, América Virtual Frontend SSR, JPH Lions, KREW HUB, ReCreo Paix, ADN 21522) | Con tu cuenta (vos) |
| empleo.adecco.com.ar | Consultora | Sí: `POST /api/Opportunities/SearchOpportunities` | 126 avisos, 3 de desarrollo (BPM, Golang Sr, Salesforce) | Cuenta Adecco |
| buscojobs.com.ar | Agregador (Next.js) | Sí: JSON en `__NEXT_DATA__`, búsqueda `?busqueda=` | Casi todo Senior y agregado de Jobleads; 1 cargada (Puntorojo Node/React híbrido) | Redirige al sitio de origen |
| ar.jobomas.com | Portal gratuito | Sí (HTML), pero casi todo son avisos de hace 2 años | Nada que encaje | Cuenta Jobomas |
| empleosit.com.ar | Portal IT | Sí: páginas `/categoria/...` → `display-job/<id>`; el RSS no sirve | 3 cargadas (Werben HR: 2 backend NestJS remoto, 1 full stack remoto). Varias son SR disfrazadas | Formulario sin cuenta pero con CAPTCHA de imagen |
| ar.unmejorempleo.com | Agregador | Sí (POST `/empleos`), pero duplica a ADN RH | Nada nuevo | Redirige |
| zonajobs.com.ar | Misma plataforma que Bumeran (Jobint) | No: Cloudflare bloquea la API; solo navegador | Lo mismo que Bumeran | Cuenta |
| bumeran.com.ar | Portal líder local | No: Cloudflare; solo navegador | 4 cargadas (Hipódromo Palermo SSr, Evolucionar Next.js/Prisma, SportClub ×2). La Jr de Hipódromo ya estaba en tu cola | Postulación rápida con tu cuenta (vos) |
| glassdoor.com.ar | Agregador de Indeed | No (muro de login) | No vale la pena | — |
| ar.indeed.com | Agregador | No (bloquea pedidos directos); en navegador anda | **La más rica en SSR/Junior locales**: 6 cargadas (Talent Connect ×2, Capgemini ×2, ASAP Consulting, Canals) | Por tu regla, nunca por Indeed: el botón lleva al sitio de la empresa |
| empleos.educacionit.com | Portal de EducaciónIT | No (AWS WAF); en navegador, 12 avisos | Solo un PHP Junior remoto | Cuenta |
| career.globant.com | Careers de Globant | Sí: `POST /api/sap/job-requisition-v1` | Solo 10 búsquedas abiertas en el mundo, 4 en Argentina (ServiceNow, SAP, UiPath, evento UADE) | Cuenta Globant |
| applicants.bairesdev.com | Portal de postulantes de BairesDev | No: Cloudflare incluso en navegador | No se pudo ver | A mano, en bairesdev.com/careers |
| recruitcrm.io | Proveedor de ATS, no un portal | — | Nada | — |

## Ofertas cargadas en la cola (24)

Computrabajo (vos postulás con tu cuenta): Ecosistemas .NET Jr (híbrido CABA); América Virtual Frontend SSR/SR (híbrido Microcentro); JPH Lions Semi Senior Node/React (Villa Martelli, modalidad sin indicar); KREW HUB Full Stack React/Next.js (híbrido Palermo, con parte docente); ReCreo Paix Full Stack apps (remoto, foco mobile); ADN Ref. 21522 Fullstack (híbrido, pide Java).

ADN RH (mail): Ref. 21285 Semi-Senior Full Stack Remoto (React, Node TS, .NET Core, SQL Server).

Lever (Claude): BlueLight React Engineer, remoto LatAm (pide título de 4 años).

EmpleosIT (formulario con CAPTCHA): Werben HR Ssr JavaScript NestJS remoto; Werben HR Ssr Backend JS fintech remoto; Werben HR Semi-senior Full-Stack 100% remoto.

Bumeran (vos): Hipódromo Palermo Semi Senior .NET Core + React (híbrido 3/2); Evolucionar Full Stack React/Next.js/Prisma (1 día en Olivos); SportClub Full Stack backend Node/TS; SportClub Full Stack frontend/mobile.

Buscojobs: Puntorojo Fullstack Node/React híbrido (redirige afuera).

Accenture (vos, Workday): Full Stack Engineer Specialist Early Career; Fullstack Node.js Mid-Level inglés avanzado.

Indeed (el botón lleva al sitio de la empresa): Talent Connect Developer SSR Node/TS/Next.js (1 día en Vicente López); Talent Connect Frontend SSR React/TS Data Viz (híbrido San Isidro); Capgemini Frontend Ssr React/TS (4+ años); Capgemini Junior Fullstack .NET Core (acepta React, salario dolarizado); ASAP Consulting Fullstack SSr C#/React legacy; Canals Junior Software Engineer (backend, 0–2 años).

## Quedaron afuera, y por qué

- Presenciales: Backend Junior Node.js "con Claude" (Bumeran, confidencial, muy buen encaje pero 100% presencial CABA); Backend Junior IoT YCC Brother (presencial Villa Crespo); Full Stack Semi Senior Del Castillo & Rossi (presencial Rosario).
- Otra ciudad con presencia: Flexxus Full Stack (Córdoba, 2 días presenciales); B&B/GLM Full Stack & AI (híbrido Rosario); Aliantec Frontend (Angular).
- Senior o 4+ años con stack que no tenés: Werben HR Front End React Ssr (4 años y liderar), Full Stack SSR/Sr (5 años), Fullstack Ssr & Sr (rol SR), Mid-Level Full Stack (4–6 años, híbrido en São Paulo); Cosys/David Rochwarger Backend .NET o Python (3+ años .NET); Analista .NET Semi Senior (3 años .NET y "más de 35 años"); ITSM Consulting Fullstack (Angular excluyente); FYG Fullstack (Java/Spring).
- Otro stack: BlueLight Laravel; Jobomas Java/Petersen; EducaciónIT PHP Junior; Accenture APX; Globant ServiceNow/UiPath.
- No son vacantes reales: Sagan "talent pool" (UnMejorEmpleo).

## Para el plan (fase 2, fuentes nuevas)

1. **Computrabajo** como fuente: HTML estable (`article.box_offer`), filtros por palabra en la URL, modalidad y fecha en la tarjeta. Las ofertas quedarían `UNSUPPORTED` (postulás vos con tu cuenta), pero son las más locales y recientes.
2. **Buscojobs**: `__NEXT_DATA__` con JSON completo; sirve para detectar empresas, aunque casi todo es Senior.
3. **ADN RH** y **Adecco**: endpoints JSON/HTML fáciles, pero traen 1 o 2 avisos útiles por mes. Baja prioridad.
4. **Bumeran/ZonaJobs/Indeed**: solo con navegador. No conviene como fuente automática; sí como paseo manual semanal de 15 minutos.
5. **BlueLight**: si se sigue el board de Lever, deduplicar por título.
