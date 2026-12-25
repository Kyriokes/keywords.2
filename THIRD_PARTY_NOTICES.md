# Avisos de terceros

Datos y código de otros proyectos que se distribuyen dentro de KeyWords, con los avisos que piden sus licencias.

## Directorio de empresas (`src/data/employers.json`)

Lo arma `scripts/import-employers.ts` con las tres listas de abajo. Los commits usados quedan en `version`, dentro del JSON.

### career-ops: registro de empleadores

Employer registry by the career-ops contributors, CC BY 4.0, https://github.com/career-ops-hq/career-ops

- **Origen:** carpeta `employers/boards/`, commit `bbbdcc62ebb025d089e1a3fcf8dc863130cc201d`.
- **Autor de la base y licenciante:** Santiago Fernández de Valderrama.
- **Licencia:** Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/
- **Sin garantías:** el material se ofrece tal como está (sección 5 de la licencia).
- **Qué se cambió:** se tomaron solo las empresas de Greenhouse, Lever, Ashby, Workable y SmartRecruiters, sin las retiradas, y de cada una solo el ATS, la dirección del board y el nombre. A las de Lever en Europa se les agregó `@eu`; los nombres se recortaron y se les quitaron los caracteres de control; las repetidas quedaron una sola vez; se sumaron empresas de ats-scrapers y se reordenó todo en un solo JSON.

### ats-scrapers: listas de empresas

- **Origen:** https://github.com/kalil0321/ats-scrapers, carpeta `ats-companies/`, commit `4432550dfd0d8bc837bef62b0b404782ea4f501a`.
- **Licencia:** MIT.
- **Qué se cambió:** se tomaron los mismos cinco ATS; se decodificaron los slugs (conservando las mayúsculas del link), se descartaron los inválidos, las empresas que ya estaban en career-ops y las que career-ops tiene retiradas.

Su aviso completo:

```
MIT License

Copyright (c) 2026 Kalil Bouzigues

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Fuentes con las que ats-scrapers encontró candidatas para estos ATS, según su `ats-companies/SOURCES.md`:

- [latmay/ats-career-page-urls](https://huggingface.co/datasets/latmay/ats-career-page-urls), CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
- [Common Crawl](https://commoncrawl.org/), índice de URLs, bajo sus condiciones de uso (https://commoncrawl.org/terms-of-use).

Crédito que figura en los aportes del registro (`employers/contributions/` y `employers/CHANGELOG.md`) y no en su archivo de avisos:

- StoreSignal ATS job boards directory, CC BY 4.0, https://creativecommons.org/licenses/by/4.0/, https://github.com/storesignalhq/ats-job-boards

### portales-empleo: empresas argentinas con HiringRoom

- **Origen:** https://github.com/natayadev/portales-empleo, `README.md`, commit `aeb462e8fb2e92cbc5cd647fbf6c074b1a94ce27`.
- **Licencia:** MIT.
- **Qué se cambió:** se tomaron solo los links a portales de HiringRoom, con el nombre de cada empresa; los micrositios quedaron afuera.

Su aviso completo:

```
MIT License

Copyright (c) 2024 Nataya Flores

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Avisos que acompañan al registro de career-ops

Copia de `employers/THIRD_PARTY_NOTICES.md` de career-ops (mismo commit). Cubre las listas de terceros que alimentan su registro.

---


Data in this directory that reaches the registry under a third party's own
license is listed here, with the notice that license requires.

Five open lists of job board addresses are used, each under its own license.
From each of them only a board's address was taken. Every address was checked
live before it was added, and the employer's name never comes from the list:
the `origin` of each contribution says where it comes from. A contribution
that uses one of these lists names it in its `origin` (see `contributions/`
and `CHANGELOG.md`). Every other row was contributed under CC BY 4.0.

### ATS Company Directory, by LastRound AI

- **License:** Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/
- **Credit:** ATS Company Directory by LastRound AI, https://lastroundai.com/blog/salary-transparency-study-2026

### ATS Career Page URLs, by Latmay

- **License:** Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/
- **Credit:** ATS Career Page URLs by Latmay, https://latmay.com (dataset: https://huggingface.co/datasets/latmay/ats-career-page-urls)

### ats-scrapers company lists

- **Source:** https://github.com/kalil0321/ats-scrapers, folder `ats-companies/`, at commit `3124192e4edf2f823d4c01a7c21639ff8944533d`
- **License:** MIT. Its notice, as the license requires:

```
MIT License

Copyright (c) 2026 Kalil Bouzigues

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### open-jobs

- **Source:** https://github.com/elliottdehn/open-jobs, at commit `6f47bc050c9536c59ac771ca14aa507a25253348`
- **License:** CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/ (no notice required; listed for completeness)

### ats-directory

- **Source:** https://github.com/moonie0201/ats-directory, at commit `055911218e6e359ef8600f2cd875932dfdfbd90b`
- **License:** CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/ (no notice required; listed for completeness)

## Bumeran, ZonaJobs y HiringRoom (`src/lib/ingest/bumeran.ts`, `src/lib/ingest/ats/hiringroom.ts`)

- **Origen:** https://github.com/strelov1/freehire, `internal/ingest/sources/bumeran.go`, `internal/ingest/sources/hiringroom.go` y sus fixtures, commit `059c74b`.
- **Licencia:** MIT.
- **Qué se cambió:** las reglas de los sitios se reescribieron en TypeScript; las fixtures (`src/lib/ingest/fixtures/bumeran-*.json` y `hiringroom-*`) están recortadas.

Su aviso completo:

```
MIT License

Copyright (c) 2026 freehire contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Marcas de ATS en los mails (`src/lib/applications/replyMatch.ts`)

- **Origen:** https://github.com/strelov1/freehire, lista `atsPseudoNames` de `internal/application/mailmatch/mailmatch.go`, commit `059c74b`.
- **Licencia:** MIT. El aviso completo es el de la sección anterior: es el mismo proyecto.
- **Qué se cambió:** se tomó solo la lista de nombres, sin espacios ("zoho recruit" y "zohorecruit" quedaron en uno); las reglas para reconocer la empresa son propias.

## Filtro del texto de los avisos (`src/lib/ingest/postingGuard.ts`, `hiddenHtml.ts` e `instructionPatterns.ts`)

### career-ops: qué se considera oculto y frases en inglés

- **Origen:** https://github.com/career-ops-hq/career-ops, `posting-guard.mjs`, commit `bbbdcc62ebb025d089e1a3fcf8dc863130cc201d`. Ese archivo es a su vez un port de `tools/posting_guard.py` de ai-job-search (ver abajo).
- **Licencia:** MIT.
- **Qué se cambió:** se tomaron las ideas (qué estilos esconden un texto, qué caracteres invisibles cuidar, palabras que mezclan alfabetos) y parte de las frases, reescritas en TypeScript para que tarden lo mismo por carácter con cualquier entrada. Acá lo oculto se quita del aviso y solo frena la aprobación automática si traía una orden.

Su aviso completo:

```
MIT License

Copyright (c) 2026 Santiago Fernández de Valderrama

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### ai-job-search: el filtro del que sale el de career-ops

- **Origen:** `tools/posting_guard.py` de https://github.com/MadsLorentzen/ai-job-search, que se mudó a https://github.com/ai-job-search-dev/ai-job-search. No se tomó código de ahí directamente: llega por el port de career-ops.
- **Licencia:** MIT.

Su aviso completo:

```
MIT License

Copyright (c) 2026 Mads Lorentzen and ai-job-search contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### prompt-guard: frases en castellano

- **Origen:** https://github.com/seojoonkim/prompt-guard, `scripts/detect.py`, commit `595a68449414131e97031ff35739cabeb69a4b53`.
- **Licencia:** MIT.
- **Qué se cambió:** se partió de sus frases en castellano y se reescribieron con el voseo y con más contexto alrededor, porque varias marcaban avisos normales.

Su aviso completo:

```
MIT License

Copyright (c) 2026 Seojoon Kim

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Ofertas que ya no están publicadas (`src/lib/ingest/boards.ts` y `liveness.ts`)

- **Origen:** https://github.com/career-ops-hq/career-ops, `liveness-api.mjs`, commit `bbbdcc62ebb025d089e1a3fcf8dc863130cc201d`.
- **Licencia:** MIT. El aviso completo es el de "career-ops: qué se considera oculto y frases en inglés", más arriba: es el mismo proyecto.
- **Qué se cambió:** se tomaron, reescritas en TypeScript, las formas de los links y las reglas de Greenhouse, Lever, Ashby, Workable y SmartRecruiters. Acá un 404 vale solo con el texto de ese portal y sin redirección, el de Lever se confirma además en la página de la oferta, se prueba también la otra escritura de la empresa y los ids se validan con más detalle.

## Requisitos obligatorios y deseables (`src/lib/ingest/requirementLabels.ts` y `stack.ts`)

- **Origen:** https://github.com/career-ops-hq/career-ops, `jd-skill-gap.mjs`, commit `bbbdcc62ebb025d089e1a3fcf8dc863130cc201d`.
- **Licencia:** MIT. El aviso completo es el de "career-ops: qué se considera oculto y frases en inglés", más arriba: es el mismo proyecto.
- **Qué se cambió:** se tomaron la idea de repartir los requisitos en dos clases, cuándo un título desconocido cierra la sección y parte de los encabezados en inglés y castellano. El recorrido está escrito de nuevo: el encabezado se reconoce por todas sus palabras, las marcas ("excluyente", "is a plus") reparten un mismo renglón, y las tecnologías las reconoce el diccionario de KeyWords.
