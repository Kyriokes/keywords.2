# PR: seguridad, rendimiento y SEO

- **Rama de origen:** `fix/seguridad-rendimiento-seo`
- **Rama de destino:** `main`
- **Link para abrirlo:** https://github.com/Kyriokes/keywords.2/pull/new/fix/seguridad-rendimiento-seo
- **Migraciones:** ninguna. Usa la tabla `UsageLog`, que ya existe en la base.

## Título

fix: seguridad, rendimiento y SEO

## Descripción

Revisión completa del código con foco en lo que se sumó desde la revisión del 12 de octubre: el MCP del agente, la búsqueda automática, la cola y las estadísticas. Cada arreglo de lógica tiene una prueba que falló antes del cambio.

### Seguridad y errores

- **Cartas sin tope real.** Regenerar la carta de la misma oferta no contaba para el máximo de 60 por día, así que se podían pedir cartas a la IA sin límite. Ahora cada pedido se anota en `UsageLog` antes de llamar a la IA, y si la IA falla se descuenta.
- **Búsquedas duplicadas.** Dos pedidos de "Buscar ahora" o de `search_now` al mismo tiempo pasaban el control de una vez por hora y creaban las mismas ofertas dos veces en la cola. Ahora la corrida se reserva en la base antes de empezar y, si la búsqueda se rompe, la reserva se devuelve.
- **Lotes del MCP sin límite.** Un solo POST podía traer miles de mensajes que corrían todos en paralelo y contaban como un pedido. Ahora el lote tiene un máximo de 20 mensajes, se procesan de a uno y cada uno cuenta para el límite por minuto.
- **Un aviso podía romper un portal entero.** Una entidad HTML fuera de rango, como `&#99999999;`, tiraba un error que descartaba todas las ofertas de ese portal en la corrida. Los caracteres nulos hacían fallar el guardado en PostgreSQL. Las dos cosas quedan resueltas, también para el texto de los CV y las ofertas pegadas a mano.
- **Links de formulario sin validar.** El link de postulación que mandan los portales se guardaba sin revisar. Ahora se descarta si no es un link http(s), y la oferta se postula desde su publicación.
- **Esperas sin fin.** Las llamadas a la IA no tenían tiempo máximo y un proveedor colgado frenaba todo. Ahora hay 30 segundos por proveedor antes de pasar al siguiente, y 20 segundos para leer un PDF o DOCX.
- **Dependencias.** `xlsx` sube a 0.20.3, que corrige prototype pollution y ReDoS. SheetJS ya no publica en npm, así que el paquete queda en `vendor/` con su huella en el lockfile y el build no depende de su servidor. `@babel/core` sube a 7.29.7.
- El límite por minuto ya no acumula claves viejas en memoria.

### Rendimiento

- El panel de postulaciones descargaba la descripción completa de cada oferta en cada visita, hasta 40 000 caracteres por oferta. Ahora la descripción se pide al abrir el detalle o al exportar a Excel.
- La librería de Excel, de unos 490 KB, se descarga solo al importar o exportar.
- Crear una postulación hace sus cuatro controles en paralelo y no relee el CV cuando el match ya viene calculado. La búsqueda automática crea decenas por corrida.
- Cuando vence el diccionario de keywords o el de roles, varios pedidos juntos lo leen una sola vez.
- `get_application` usa una consulta en vez de dos.

### SEO

- `robots.txt` y `sitemap.xml` redirigían al login en producción, así que los buscadores no podían leerlos. Ahora existen y son públicos, junto con `manifest.webmanifest`.
- La portada suma datos estructurados `WebSite` y `WebApplication`, idioma `es-AR`, color de tema y autor.
- Las páginas de `/user`, `/admin`, el login y las de error de acceso llevan `noindex`.

### Cómo se verificó

- 438 pruebas pasan; antes eran 406.
- `tsc` sin errores. `eslint` sin errores, con una advertencia que ya existía en la tabla.
- `next build` pasa. Con `next start` en local, `robots.txt`, `sitemap.xml` y el manifiesto responden 200 sin sesión, y `/user/dashboard` sigue redirigiendo al login.
- `pnpm audit --prod` baja de 4 alertas a 1.

### Lo que no se verificó

- Los flujos con sesión iniciada no se probaron en el navegador: abrir el detalle de una postulación, exportar e importar el Excel y regenerar una carta. Conviene probarlos en el deploy de prueba antes de unir.

### Lo que queda sin cambiar

- La alerta moderada de `sprintf-js` llega por `mammoth`, que solo lo usa en su línea de comandos. No hay versión corregida.
- El cron diario no reserva la corrida como "Buscar ahora". Si coincide con una búsqueda manual, puede correr dos veces; es poco probable porque corre una vez por día.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
