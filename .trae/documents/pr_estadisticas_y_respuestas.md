# Pull request: estadísticas de la búsqueda y respuestas más naturales

- **De:** `feature/agent-postulaciones`
- **A:** `produccion-antes-de-estadisticas`. Es una rama que apunta a la versión de producción anterior (`a2f070a`). Hace falta porque `main` ya tiene todo y GitHub no deja abrir un pull request sin diferencias. Aceptarlo no toca `main` ni producción.
- **Commits:** `0a8ea5f..22e410b` (15 commits, 39 archivos)
- **Link para abrirlo (con el título ya puesto):** https://github.com/Kyriokes/keywords.2/compare/produccion-antes-de-estadisticas...feature/agent-postulaciones?expand=1&title=Estad%C3%ADsticas%20de%20la%20b%C3%BAsqueda%2C%20CV%20por%20idioma%20y%20respuestas%20m%C3%A1s%20naturales%20al%20postular

## Título

```
Estadísticas de la búsqueda, CV por idioma y respuestas más naturales al postular
```

## Descripción (copiar todo lo que está dentro del bloque)

```markdown
## Qué cambia

**Estadísticas de la búsqueda** (`/user/stats`, link "Resultados" en el menú)
- Cada búsqueda (cron, "Buscar ahora" o Claude) se guarda en `SearchRun`, y cada oferta que llega en `IngestedOffer`, con su decisión: entra a la cola, pasa los filtros, se descarta, es de otro rol o ya estaba en la cuenta. Las ofertas se guardan 90 días.
- La página muestra el embudo (ofertas → aprobadas → enviadas → entrevistas), el ranking de portales, los motivos de descarte agrupados, las empresas que más publican, los roles, las últimas búsquedas y de dónde salió cada respuesta enviada.
- La búsqueda ya no corta cuando se llena la cola: sigue evaluando y anota las que pasan para la próxima.
- Nueva herramienta del MCP `get_search_stats` (7, 30 o 90 días) para la revisión semanal desde Claude.
- En Cola → "Enviadas por Claude": botones "Me llamaron a entrevista" y "Me rechazaron", para que el embudo sepa qué termina en entrevista.

**CV por idioma**
- Cada CV tiene idioma, link público y ruta del PDF. `get_candidate` los devuelve en `cvFiles` y Claude sube el del idioma de la oferta.

**Respuestas y cartas más naturales**
- `voice.ts`: guía de redacción (`WRITING_GUIDE`) y detector de 27 muletillas de IA (`findAiTells`), que también reconoce el apóstrofo curvo (I’m).
- La carta se escribe con la guía. Si sale con muletillas, se pide una vez más y se queda la que tenga menos. Nunca queda una oferta sin carta.
- Cada respuesta tipo tiene un `mode`: `VERBATIM` se copia tal cual (sueldo, visa, años) y `ADAPT` Claude la reescribe para cada oferta. Se elige con una casilla en Plantillas, que además muestra cuántas veces se usó cada una.
- Cada respuesta enviada guarda su `origin` (`TEMPLATE`, `ADAPTED`, `NEW` o `AGENT`).
- El MCP devuelve `writingGuide` en `get_candidate`, y `mode`, `usedCount` y `lastAdapted` en `list_answer_templates`.

## Por qué

Para saber qué portales traen ofertas de mis puestos y cuáles terminan en entrevista, y para que las cartas y respuestas no suenen escritas por una IA.

## Migraciones

Tres, todas aditivas y ya aplicadas en Neon:
- `20261020180000_cv_files`: columnas `language`, `fileUrl` y `filePath` en `CV`.
- `20261021120000_search_stats`: tablas `SearchRun` e `IngestedOffer`.
- `20261021130000_answer_modes`: `AnswerTemplate.mode` (default `VERBATIM`) y `ApplicationAnswer.origin` (nullable).

## Cómo se verificó

- 319 tests en verde (vitest), `tsc` y `eslint` sin errores, `next build` OK.
- En producción: el MCP devuelve los campos nuevos y las plantillas se pueden marcar como "se adapta".
- Falta la prueba real de `/postular` con 2 ofertas.

## Para revisar

- Si crear una oferta falla por otro motivo que no sea el límite, se anota como "pasa" y se reintenta en la próxima búsqueda.
- El ranking de roles no cuenta las ofertas que ya estaban en la cuenta, así que el total de roles no da igual al de ofertas.
- Detalles conocidos que quedan para después:
  - la fecha de cada búsqueda es la hora en que terminó;
  - guardar las ofertas suma unos segundos a cada búsqueda;
  - en la primera búsqueda, las ofertas que ya estaban en la cuenta cuentan como nuevas;
  - "Me rechazaron" no pide confirmación.

La skill `/postular` se actualizó aparte, en `Kyriokes/KW-Claude-Plugin` (`8f6c97e..ade31f8`).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```
