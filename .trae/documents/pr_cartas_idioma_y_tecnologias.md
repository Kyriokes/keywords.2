# Pull request: cartas en el idioma de la oferta y sin tecnologías inventadas

- **De:** `feature/agent-postulaciones`
- **A:** `main` (al aceptarlo se actualiza producción)
- **Commit:** `6c7c022`
- **Link para abrirlo (con el título ya puesto):** https://github.com/Kyriokes/keywords.2/compare/main...feature/agent-postulaciones?expand=1&title=Cartas%20en%20el%20idioma%20de%20la%20oferta%20y%20sin%20tecnolog%C3%ADas%20que%20no%20est%C3%A1n%20en%20el%20CV

## Título

```
Cartas en el idioma de la oferta y sin tecnologías que no están en el CV
```

## Descripción (copiar todo lo que está dentro del bloque)

```markdown
## Qué pasaba

- Muchas cartas salían en castellano para ofertas en inglés (Bluelight, Railway, CyberArrow, Parqet…). Las instrucciones a la IA están en castellano y solo decían "en el mismo idioma de la oferta": los modelos gratuitos contestan en el idioma de las instrucciones. Además se usaba siempre la última carta modelo editada, sin mirar su idioma.
- La carta de Draftboard decía que el candidato tenía experiencia con Go, que no está en el CV. La regla "usá solo lo del CV" estaba en el pedido, pero nada lo verificaba.

## Qué cambia

- `language.ts`: detecta si un texto está en castellano o en inglés contando palabras funcionales (sin IA).
- El pedido nombra el idioma ("Escribila en inglés…") y lo repite al final en ese idioma.
- Se elige la carta modelo en el idioma de la oferta (`pickTemplate`).
- Con el diccionario de keywords se calculan las tecnologías que pide la oferta y no están en el CV, y se le pide no nombrarlas.
- Después de generar, la carta se revisa con reglas fijas: idioma, tecnologías que el CV no respalda y muletillas de IA. Si algo falla, se pide una vez más señalando qué corregir y queda la mejor de las dos (pesa más el idioma, después las tecnologías, después las muletillas). Nunca queda una oferta sin carta.
- Si el diccionario no responde, la carta se genera igual, sin ese chequeo.

## Cómo se verificó

- 332 tests en verde (vitest), `tsc` y `eslint` sin errores.
- Tests nuevos: detección de idioma, pedido con idioma y tecnologías faltantes, elección de la carta modelo, reintento por idioma equivocado y por tecnología inventada, y diccionario caído.

## Para revisar

- Las tecnologías permitidas son las del CV, la carta modelo y el nombre de la empresa, para que "Hi Railway team" no cuente como tecnología inventada.
- Una carta que nombra una tecnología de la oferta para decir que no la tiene también cuenta como problema: el pedido indica no nombrarlas.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```
