# PR: Get on Board por categoría completa y match solo con tecnologías

- **Rama de origen:** `feature/busqueda-getonbrd-y-match`
- **Rama de destino:** `main`
- **Link para abrirlo:** https://github.com/Kyriokes/keywords.2/pull/new/feature/busqueda-getonbrd-y-match
- **Migraciones:** ninguna.

## Título

feat(busqueda): Get on Board por categoría completa y match solo con tecnologías

## Descripción

En la última semana, de 641 ofertas de los puestos buscados pasaron los filtros 11, y de Get on Board y Greenhouse ninguna. Una copia local de los filtros, corrida contra las ofertas publicadas el 25/10, mostró dos causas en el código. Las dos tienen pruebas que fallaron antes del cambio.

### Get on Board lee las categorías de desarrollo enteras

Antes se buscaba cada puesto en inglés y se leía solo la primera página de cada búsqueda. Se veían 147 ofertas, y los avisos con título en castellano ("Desarrollador/a Full-Stack Jr") no aparecían. Ahora, además de buscar cada puesto (lo que sirve para cualquier rol), se leen enteras las categorías Programación y Machine Learning & AI: hasta 6 páginas de 100 por categoría. Hoy son 4 páginas de Programación y 1 de IA, así que una búsqueda hace 11 pedidos a Get on Board en vez de 6.

Con los filtros nuevos, Get on Board pasa de 147 a 391 ofertas, de las cuales 267 son de los puestos buscados.

### El match cuenta solo tecnologías

El match era la cantidad de keywords de la oferta que están en el CV, dividida por todas las keywords detectadas en el aviso. Ese total incluía habilidades blandas ("Comunicación" faltaba en 169 ofertas, "Trabajo en equipo" en 131) y metodologías genéricas ("Code Review", "Troubleshooting"). Casi ningún CV las nombra, así que bajaban el porcentaje sin decir nada del stack. Por ejemplo, "Desarrollador Full-Stack" de Mediastream daba 29% y contando solo tecnologías da 80%.

Ahora `computeMatchScore` recibe la categoría de cada keyword y no cuenta `OTRA` ni `METODOLOGIA`. Las keywords sin categoría (nuevas, sin verificar) sí cuentan. Se usa en la búsqueda automática y al cargar una oferta a mano o desde el agente. En ese segundo caso, la categoría se lee de la base, porque los términos pueden ser keywords nuevas. El mínimo de cada usuario no cambia. El match también puede bajar cuando el stack no coincide: "Back-end Software Engineer" de Zaelot pasa de 35% a 25%.

### Resultado medido

Copia local de los filtros, con el diccionario de la semilla y el CV activo, contra las ofertas publicadas el 25/10:

| | Antes | Después |
|---|---|---|
| Get on Board: ofertas leídas | 147 | 391 |
| Get on Board: pasan los filtros | 4 | 21 |
| Greenhouse (12 empresas seguidas): pasan | 3 | 3 |

Greenhouse no mejora con estos cambios: casi todas sus ofertas son de EE.UU. o Europa, o piden otro stack. Eso se resuelve cambiando las empresas que se siguen en el panel.

Las ofertas que ya están en la cuenta conservan el match con que se guardaron. El cálculo nuevo vale para las que entren desde ahora.

### Pruebas

- `sources.test.ts`: Get on Board busca cada puesto y lee las dos categorías página por página. No pasa de 6 páginas aunque el portal diga que hay más.
- `prepare.test.ts`: el match ignora habilidades blandas y metodologías, cuenta las keywords sin categoría y devuelve null si la oferta solo nombra habilidades blandas.
- `run.test.ts`: en la búsqueda, las habilidades blandas del aviso no bajan el match.
- `create.test.ts`: al cargar una oferta, el match tampoco las cuenta.

`vitest run`: 444 pruebas pasan. `tsc --noEmit` y `eslint` sin errores.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
