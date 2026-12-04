**Título:** feat(busqueda): nivel de Get on Board al ingresar y SuccessFactors como portal manual

## Qué cambia

Dos arreglos chicos que salieron de la segunda tanda real de `/postular` (20 y 21/10/2026). El resto de las propuestas de `experiencia_postular_2026-10-20.md` ya estaba en `main`.

- **Nivel de Get on Board.** La API de Get on Board sí trae el nivel de cada oferta (Junior, Semi Senior, Senior, Expert, No experience), pero hay que pedirlo en `expand`. Antes no se pedía, así que una oferta "Senior" cuyo título no lo decía pasaba sin la regla del 60% de match. Ahora `parseGetOnBoard` llena `seniorityHint` (Expert cuenta como Senior, para que pase por el mismo filtro de años y match).
- **SuccessFactors como portal manual.** `successfactors.eu` y `careers.capgemini.com` entran a `MANUAL_DOMAINS` en `applyMode.ts`: el formulario obliga a elegir una contraseña, es decir, crear una cuenta. Esas ofertas quedan como `UNSUPPORTED` y las envía el usuario.

## Cómo se probó

- Dos tests nuevos, vistos fallar antes del cambio: `sources.test.ts` (nivel de Get on Board, con los casos Senior, Semi Senior, Junior, No experience, Expert, relación sin expandir y sin nivel) y `applyMode.test.ts` (SuccessFactors y Capgemini).
- `pnpm test`: 37 archivos, 406 tests en verde. `pnpm exec tsc --noEmit` y `eslint` de los archivos tocados, sin errores.
- La API de Get on Board se consultó con `curl` el 21/10: las 50 ofertas de la muestra traían `seniority` expandido.

## Sin migración, sin cambios en el MCP

No toca la base de datos ni las herramientas del MCP. No hace falta reconectar nada.

## Aparte, en el repo del plugin (`KW-Claude-Plugin`)

La skill `/postular` pasa a 0.5.0 (commit local `62084db`, sin subir): si el link es de Indeed busca la oferta en el sitio de la empresa antes de pasarla a NEEDS_USER, y suma notas de Teamtailor, Breezy HR y SuccessFactors, de los formularios que prohíben IA, de las evaluaciones previas y de las casillas tildadas de fábrica.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
