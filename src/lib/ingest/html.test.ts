import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_HTML_LENGTH, decodeEntities, htmlToText } from "./html";

/** La versión anterior, con regex de costo cuadrático: es la referencia de qué texto tiene que salir. */
function legacyHtmlToText(rawHtml: string): string {
    const html = rawHtml.replace(/\u0000/g, "");
    const source = /&lt;\/?[a-z]/i.test(html) ? decodeEntities(html) : html;
    return decodeEntities(
        source
            .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
            .replace(/<li[^>]*>/gi, "\n• ")
            .replace(/<\/(p|div|h[1-6]|ul|ol)>|<br\s*\/?>/gi, "\n")
            .replace(/<[^>]+>/g, "")
    )
        .replace(/[ \t]+/g, " ")
        .replace(/\n\s*\n\s*/g, "\n\n")
        .trim();
}

const fixture = (name: string) => readFileSync(path.join(__dirname, "fixtures", name), "utf8");

/** Cuánto tarda en milisegundos. */
function elapsed(task: () => void): number {
    const started = performance.now();
    task();
    return performance.now() - started;
}

describe("decodeEntities", () => {
    it("lee las letras con acento y los signos del castellano", () => {
        expect(decodeEntities("&iquest;Qu&eacute; programaci&oacute;n? &Ntilde;and&uacute; &laquo;ping&uuml;ino&raquo; &ndash; 1&ordm;")).toBe(
            "¿Qué programación? Ñandú «pingüino» – 1º"
        );
    });

    it("lee los símbolos comunes y las letras de otros idiomas", () => {
        expect(decodeEntities("10 &times; 2 &divide; 5 &plusmn; 1 &copy; Acme&reg; Cloud&trade; &sect;3 &frac12; &pound;5 a &rarr; b &le; c")).toBe(
            "10 × 2 ÷ 5 ± 1 © Acme® Cloud™ §3 ½ £5 a → b ≤ c"
        );
        expect(decodeEntities("&Aring;ngstr&ouml;m, Stra&szlig;e")).toBe("Ångström, Straße");
    });

    it("el guion opcional no deja nada en el medio de la palabra", () => {
        expect(decodeEntities("Java&shy;Script")).toBe("JavaScript");
    });

    it("lo que no conoce queda como está", () => {
        for (const text of ["&noexiste;", "&qacute;", "&constructor;", "&acute;"]) expect(decodeEntities(text)).toBe(text);
        expect(decodeEntities("&AMP;&Nbsp;")).toBe("& ");
    });
});

describe("htmlToText: mismo texto que antes", () => {
    it.each(["computrabajo-detail.html", "computrabajo-list.html"])("da lo mismo que la versión anterior con %s", (name) => {
        const html = fixture(name);
        expect(html.length).toBeLessThan(MAX_HTML_LENGTH);
        expect(htmlToText(html)).toBe(legacyHtmlToText(html));
    });

    it.each([
        ["<p>Buscamos &amp; ofrecemos</p><ul><li>React</li><li>Node</li></ul>"],
        ["&lt;p&gt;Hola &amp;amp; chau&lt;/p&gt;"],
        ["<style>p{}</style><p>Texto</p><script>alert(1)</script>"],
        ["<SCRIPT type='x'>a</script >b</ScRiPt>c<Style>d</STYLE>e"],
        ["<script>sin cierre <p>queda</p>"],
        ["<script>uno</style>dos</script>tres<style>cuatro"],
        ["<scripty>a</script>b"],
        ["<LI class='a'>uno<li\n>dos<link rel=x>tres"],
        ["a < b y c > d"],
        ["a <> b <<i>> c"],
        ["<a href=\"</p>\">link</a>"],
        ["<li <li <li >x"],
        ["texto <li sin cerrar"],
        ["<br><br/><BR />uno<br  \n/>dos</P></DIV></h3></h7>"],
        ["<p>uno</p>\n\n\n<p>dos</p> \t <div>tres</div>"],
        ["<<<>>>"],
        ["<script><script></script></script>"],
        ["<style></style"],
    ])("da lo mismo que la versión anterior con %j", (html) => {
        expect(htmlToText(html)).toBe(legacyHtmlToText(html));
    });

    it("da lo mismo que la versión anterior con HTML armado al azar", () => {
        const tokens = [
            "<", ">", "</", "/>", "<li", "<LI ", "<li>", "<script", "<script>", "</script>", "</SCRIPT>", "<style>", "</style>", "<p>", "</p>",
            "<div class=\"a\">", "</div>", "<br>", "<br />", "</ul>", "</h2>", "&lt;", "&gt;", "&amp;", "&nbsp;", "&#233;", " ", "\n", "\t", "hola", "x", "\"", "=",
        ];
        // Generador determinístico: el test tiene que dar siempre lo mismo
        let seed = 20261130;
        const random = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 0x100000000;
        };
        let compared = 0;
        for (let round = 0; round < 3000; round++) {
            const length = 1 + Math.floor(random() * 14);
            const html = Array.from({ length }, () => tokens[Math.floor(random() * tokens.length)]).join("");
            // Un tag escapado al lado de uno de verdad antes se tomaba por un tag: ahora es texto a la vista
            if (/&lt;\/?[a-z]/i.test(html)) continue;
            compared++;
            expect(htmlToText(html), JSON.stringify(html)).toBe(legacyHtmlToText(html));
        }
        expect(compared).toBeGreaterThan(2_500);
    });
});

describe("htmlToText: una oferta armada para trabar la búsqueda", () => {
    const SIZE = 300_000;
    const repeat = (piece: string) => piece.repeat(Math.ceil(SIZE / piece.length));

    it.each([
        ["<li ", repeat("<li ")],
        ["<", repeat("<")],
        ["<script", repeat("<script")],
        ["<style", repeat("<style")],
        ["<br", repeat("<br ")],
        ["&lt;li (escapado)", repeat("&lt;li ")],
        ["&lt;script (escapado)", repeat("&lt;script")],
        ["<script> sin cierre y con </style>", repeat("<script></style>")],
        ["saltos de línea", repeat("\n \r")],
    ])("termina enseguida con %s repetido", (_name, html) => {
        expect(elapsed(() => htmlToText(html))).toBeLessThan(500);
    });

    it("no procesa más que el tope de tamaño", () => {
        const html = `<p>inicio</p>${"a".repeat(MAX_HTML_LENGTH)}<p>fin</p>`;
        const text = htmlToText(html);
        expect(text.startsWith("inicio")).toBe(true);
        expect(text).not.toContain("fin");
        expect(text.length).toBeLessThanOrEqual(MAX_HTML_LENGTH);
    });

    it("una entrada enorme tampoco tarda", () => {
        expect(elapsed(() => htmlToText(repeat("<li ").repeat(40)))).toBeLessThan(500);
    });
});
