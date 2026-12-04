# PR: `feature/postular-aprende` → `main`

## Título

feat: filtros nuevos, preferencias que se aprenden, Computrabajo y historial filtrable

## Descripción

Versión "postular aprende" del flujo de postulaciones: KeyWords trae más ofertas que encajan, descarta antes lo que no sirve, recuerda por qué descartás y pide menos pasos por postulación.

**Antes de hacer merge:** aplicar la migración `20261022120000_skip_reasons_and_preferences` con `pnpm prisma migrate deploy` (solo agrega columnas opcionales o con default y la tabla `SearchPreference`). Después del deploy, reconectar el MCP en la sesión de `/postular` para ver las herramientas nuevas.

### Historial
- La tabla de "Historial de Postulaciones" filtra por estado (con cantidades) y recuerda el filtro entre visitas. El detalle muestra las notas y el motivo del descarte.

### Motivos de descarte y preferencias
- Descartar (en la web y desde el chat) guarda el motivo (`skipReason`, `skipDetail`) y suma una línea a las notas en vez de pisarlas.
- Un descarte por tecnología o por empresa crea una preferencia (`SearchPreference`, origen LEARNED) y la búsqueda deja de traer esas ofertas. Se ven y se borran en el panel de la cola ("Lo que KeyWords aprendió de vos"), donde también se cargan a mano frases que descartan.
- Reglas nuevas en la búsqueda: aprobar solas desde un match, sueldo mínimo en USD (se descarta lo que publica menos) y en ARS (referencia para Claude), tope de ofertas por empresa en 30 días.
- Estadísticas: "Por qué descartaste vos", con los detalles más repetidos.

### Filtros al ingresar
- Aviso en otro idioma; idioma exigido (alemán, ruso, portugués…) salvo que sea "un plus"; talent pools y convocatorias abiertas; tareas para entrenar IA y voluntariado aunque el título parezca normal; región en el título ("(Europe)", "US only"); sueldo publicado por debajo del mínimo; frases a evitar.
- Nivel deducido del título ("Engineer 4", "L5") o del comienzo de la descripción, y el que informa el portal (Himalayas): un Senior sin la palabra en el título ahora pide el match alto.
- Advertencias que no bloquean (Senior, horario de EE.UU., viajes, modalidad sin indicar): van a las notas y frenan la aprobación automática.
- Repetidas entre portales (misma empresa y mismo título): no se duplican; si la que está no tiene formulario y llega desde el ATS de la empresa, se le suma el link directo.
- Stack de la sección de requisitos: si nombra dos o más tecnologías y ninguna está en el CV, se descarta. Tecnologías y empresas a evitar.
- Ofertas que seguías en un ATS y ya no aparecen: pasan a descartadas con motivo "Oferta cerrada".
- Notas con fecha de publicación, match, "falta: X, Y, Z" y advertencias. Los portales informan fecha, rango de sueldo y nivel.

### Menos pasos por postulación
- `get_queue` filtra por `applyMode`: la tanda de Claude trae solo formularios que puede completar.
- `add_offer` decide el `applyMode` por el dominio del formulario: Indeed, LinkedIn, EmpleosIT, JobLeads y Remote OK quedan como manuales aunque el agente mande otra cosa.
- Las cartas ya no se generan al aprobar: `prepare_cover_letter` las genera cuando el formulario tiene campo de carta (o "Generar con IA" en la web).
- `lastAdapted` saltea las opciones elegidas de un desplegable.
- Herramientas MCP nuevas: `get_preferences`, `save_preference`, `delete_preference`, `set_search_rules`, `prepare_cover_letter`. `review_offers` y `record_result` aceptan `reason` y `detail` y devuelven `learned`. Versión del servidor `0.2.0` (`serverVersion` en `get_candidate`).

### Computrabajo
- Fuente nueva "Computrabajo (Argentina)": dos páginas de resultados por puesto y el detalle de las ofertas de la última semana. Entran como manuales (se postulan con la cuenta del usuario). Hay que marcarla en el panel; conviene probarla primero con "Probar filtros" desde el Preview.

### Skill `/postular` (KW-Claude-Plugin 0.4.0)
- `get_preferences` al empezar, descartes con motivo, tanda solo con formularios de Claude, chequeo de 10 segundos antes de completar, carta solo si hay campo, cierre con las manuales agrupadas por portal, notas por portal de la primera tanda real.

## Verificación

- `pnpm test`: 430+ tests (eligibility, run, computrabajo, tools, skip, preferences, searchStats, notes, answers, summary, stack, language).
- `pnpm exec tsc --noEmit` y `pnpm exec eslint` sin errores.
- Pendiente con datos reales: "Probar filtros" en la cola, una tanda de `/postular` con la skill nueva y Computrabajo desde el Preview de Vercel.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
