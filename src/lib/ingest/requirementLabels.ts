// Cómo dicen los avisos qué es obligatorio y qué es deseable: los encabezados y las marcas de un renglón, en
// castellano y en inglés. Funciones puras. Lo escribe quien publica la oferta: todo mira tramos con tope de largo.

/** "mixed": el encabezado junta las dos cosas y no dice cuál es cuál. "other": ya no son requisitos. */
export type SectionKind = "required" | "preferred" | "mixed" | "other";
export type MarkKind = "required" | "preferred";

/** Un encabezado más largo que esto es una frase. */
const MAX_LABEL_LENGTH = 100;
const MAX_CLOSER_WORDS = 8;
/** "Valoramos especialmente que tengas experiencia en:" */
const MAX_INTRO_WORDS = 14;

/** Un texto corto como palabras sueltas: minúsculas, sin tildes, sin apóstrofos ("we're" → "were") ni signos. */
function plainWords(text: string): string[] {
    const plain = text.normalize("NFD").replace(/[\u0300-\u036f'’]/g, "").replace(/&/g, " and ").toLowerCase();
    return plain.match(/[a-z0-9]+/g) ?? [];
}

const wordSet = (text: string) => new Set(text.trim().split(/\s+/));

/** Lo único que puede tener un encabezado de requisitos: con cualquier otra palabra ("Requirements gathering") es una frase. */
const HEADING_WORDS = wordSet(`
    a about abilities ability able additional and applicant are background basic be being best better bonus bring brownie candidate candidates
    core could credit desirable desired d essential even experience expertise extra extras fit for from general good great
    hard have haves having i id ideal ideally if in is it its job key knowledge like ll looking love main make mandatory may
    might minimum must need needed nice nicer not of on optional or our out plus pluses point points position preferable
    preferably preferred professional profile qualification qualifications re required requirement requirements role seek
    seeking should skill skills skillset stand standout table team technical that the these things this to us we wed well were what
    who will with would you youll your youve expect require include includes important also succeed
    success set sets apart thrilled
    adicional adicionales ademas al algunas algunos aptitudes buscado buscada buscamos calificaciones como competencias con condiciones
    conocimiento conocimientos cumplir de deberias debes del deseable deseables deseado deseados diferencial diferenciales e el en es
    esta este incluye importante nos encantaria
    esperamos excluyente excluyentes experiencia experiencias extras habilidades ideal idealmente imprescindible imprescindibles indispensable
    indispensables la las lo los minima minimas minimo minimos necesaria necesarias necesario necesarios necesitamos necesitas
    no o obligatoria obligatorias obligatorio obligatorios opcional opcionales para pedimos perfil persona pero posicion principales
    puesto puntos que quien quienes requerida requeridas requerido requeridos requerimiento requerimientos requerimos requisito
    requisitos rol saber se sera seria si sobre son suma sumamos suman sumara sumaria sumarian te tecnica tecnicas tecnico tecnicos
    tecnologias tener tenes tengas ti tu tus un una valora valorable valorables valorada valorado valoramos valoran valorara
    valoraran valoraremos valoramos vos y
`);

const NEGATED =
    /\b(?:no|not|non) (?:(?:es|son|strictly) )?(?:excluyentes?|obligatori[oa]s?|indispensables?|imprescindibles?|necesari[oa]s?|requerid[oa]s?|required|mandatory|essential)\b/g;
const PREFERRED_LABEL =
    /\b(?:nice to haves?|nice if|(?:good|great) (?:to have|if)|would be (?:a )?(?:great|nice|good|ideal|plus|bonus)|(?:would|wed)(?: also)? love|^could have$|preferred|preferabl[ey]|ideally|bonus|plus(?:es)?|desirable|desired|optional|extra (?:credit|points?)|extras|brownie points|stand ?out|sets? you apart|be thrilled|nos encantaria|even better|desead[oa]s?|deseables?|valora(?:n|ra|ran|d[oa]|bles?|mos|remos)?|suma(?:n|ra|ria|rian|mos)?|puntos extra|ideal si|seria ideal|idealmente|opcional(?:es)?|diferencial(?:es)?)\b/;
/** Lo que dice que es obligatorio. Al lado de una de las de arriba, el encabezado mezcla las dos cosas. */
const STRICT_LABEL =
    /\b(?:must|mandatory|required|minimum|basic|essential|excluyentes?|obligatori[oa]s?|indispensables?|imprescindibles?|requerid[oa]s?|minim[oa]s?|necesari[oa]s?)\b/;
const REQUIRED_LABEL =
    /\b(?:requirements?|qualifications?|skills?|skillset|expertise|abilities|requisitos?|requerimientos?|conocimientos?|habilidades|competencias|aptitudes|calificaciones|perfil|buscamos|pedimos|requerimos|(?:que|te) (?:esperamos|necesitamos|necesitas|tenes|tengas|debes|deberias)|sobre (?:vos|ti)|about you|looking for|good fit|(?:ideal|best) candidate|your (?:background|experience|profile))\b|^what (?:you|youll|we|were)\b|^who (?:you|youll)\b|^should have$|^(?:you|youll|youve) (?:are|have|bring|need|will|should|may|might|could)\b|^youve$/;

/** Lo que nombra otra sección del aviso, solo o seguido de "de", "y", "at"… */
const OTHER_NOUN =
    "(?:benefits?|perks?|compensation|salary|pay|remuneration|responsibilit(?:y|ies)|duties|tasks|culture|values|mission|vision|team|company|process|stack|offer|location|schedule|hours|conditions|role|job|position|opportunity|description|details|overview|summary|" +
    "beneficios?|responsabilidades|funciones|tareas|cultura|valores|mision|equipo|empresa|oferta|propuesta|salario|sueldo|remuneracion|proceso|condiciones|modalidad|horarios?|jornada|ubicacion|lugar|rol|puesto|desafio|objetivo|descripcion|resumen|detalles)";
const OTHER_LABEL = new RegExp(
    "^(?:(?:the|our|your|key|main|core|job|tech|hiring|interview|working|nuestr[oa]s?|tus?|las?|los|el|principales) )*" +
        `${OTHER_NOUN}(?: (?:and|y|e|of|de|del|at|en|for|para|range|package|principales|adicionales|contratacion|include|includes|are|son|seran|incluyen)\\b.*)?$` +
        "|^(?:about (?!\\d)|sobre |acerca de |why |por que |how (?:to|we) |como (?:postular|aplicar|trabaj|es |sigue)|who we are|who are we|quienes somos|" +
        "what (?:we|youll|you will|you) (?:offer|do|get|can expect|be |work|own)|what to expect|whats in it for you|que podes esperar|(?:you will|youll)$|(?:(?:lo|que|te|les|le) )*(?:ofrecemos|brindamos|proponemos|vas a |haras|hacemos)|se ofrece|" +
        "in this role|day to day|dia a dia|life at |working at |join |equal opportunity|eeo|diversity|diversidad|igualdad|apply|to apply|next steps|postula|additional information|informacion adicional)"
);
/** Frases que abren otra parte del aviso aunque sigan de largo, sin encabezado. */
const OTHER_SENTENCE =
    /^(?:(?:te |les |le )?(?:ofrecemos|brindamos)|se ofrece|we offer|we provide|somos una?|we are an?|were an?|postulate|apply (?:now|here|at|by)|send (?:us|your)|envia(?:nos|r)?|enviar|[a-z0-9]+ is an equal opportunity) /;

/** Subtítulos que ordenan los requisitos por tema: no cierran la sección. */
const TOPIC =
    /^(?:(?:technical|soft|hard|other|otros|otras|habilidades|skills) )?(?:front ?end|back ?end|full ?stack|mobile|data|databases?|datos|bases? de datos|cloud|nube|devops|infra(?:structure|estructura)?|testing|qa|tools?|tooling|herramientas|tecnologias|technolog(?:y|ies)|(?:programming )?languages?|lenguajes(?: de programacion)?|frameworks?|libraries|librerias|idiomas?|ingles|english|education|educacion|formacion|estudios|experience|experiencia|skills|technical|tecnic[oa]s?|personales|blandas|soft|hard|security|seguridad|architecture|arquitectura|general(?:es)?|others?|otr[oa]s)$/;

/** Qué sección abre un encabezado, sin los dos puntos ni lo que sigue; null si no se reconoce como encabezado. */
export function headingKind(label: string): SectionKind | null {
    if (label.length > MAX_LABEL_LENGTH) return null;
    const words = plainWords(label);
    if (words.length === 0) return null;
    if (words.every((word) => HEADING_WORDS.has(word))) {
        const key = words.join(" ").replace(NEGATED, "opcional");
        const preferred = PREFERRED_LABEL.test(key);
        const strict = STRICT_LABEL.test(key);
        if (preferred) return strict ? "mixed" : "preferred";
        if (strict || REQUIRED_LABEL.test(key)) return "required";
    }
    return words.length <= MAX_CLOSER_WORDS && OTHER_LABEL.test(words.join(" ")) ? "other" : null;
}

/** true si la frase empieza otra parte del aviso ("Ofrecemos un ambiente…", "Somos una empresa…"). */
export const opensOtherPart = (sentence: string) => OTHER_SENTENCE.test(`${plainWords(sentence.slice(0, MAX_LABEL_LENGTH)).join(" ")} `);

/** true si parece un título que no se reconoce ("Core values") y no un subtítulo de los requisitos ("Backend"). */
export function isUnknownTitle(line: string): boolean {
    if (line.length > MAX_LABEL_LENGTH || /[.,;]$/.test(line)) return false;
    const words = plainWords(line);
    return words.length > 0 && words.length <= MAX_CLOSER_WORDS && !TOPIC.test(words.join(" "));
}

const PREFERRED_MARK = [
    "(?:nice|good|great)[- ]to[- ]haves?",
    "(?:would|will) be (?:an? )?(?:huge |big |strong |added |real )?(?:nice|great|good|ideal|helpful|beneficial|advantageous|advantage|asset|plus|bonus|preferred|desirable)",
    "(?<!just )(?<!only )(?:(?:is|are) )?an? (?:huge |big |strong |added |real |definite |major |nice )?(?:plus|advantage|asset|bonus)",
    "bonus points?",
    "preferred|preferably|ideally|desirable|advantageous|optional|extra points",
    "not (?:strictly |necessarily |a hard |a )?(?:required|mandatory|necessary|essential|must|requirement)",
    "deseables?|opcional(?:es)?|valorables?|valoramos|valoraremos|puntos extra",
    "se valora(?:n|r[aá]n?|r[ií]an?)?",
    "(?:(?:es|son|ser[aá]|ser[ií]a|como) )?un (?:gran )?plus",
    "suma(?:n|r[aá]n?|r[ií]an?|mos)? (?:muchos )?puntos|sumar[ií]an?|suma(?= si )",
    "ideal(?:mente| si)|ser[ií]a ideal|(?:es|ser[ií]a) una ventaja|un diferencial",
    "preferentemente|preferiblemente|de preferencia",
    "no (?:es |son |ser[aá] )?(?:un requisito )?(?:excluyentes?|obligatori[oa]s?|necesari[oa]s?|indispensables?|imprescindibles?|requerid[oa]s?)",
    // Al empezar el renglón alcanza con la palabra: "Plus: Docker", "Bonus if you know Go"
    "^\\s*(?:plus|bonus)(?=\\s*:|\\s+(?:si|if)\\s)",
].join("|");
const REQUIRED_MARK = [
    "excluyentes?|imprescindibles?|indispensables?|obligatori[oa]s?|requerid[oa]s?",
    "must[- ]haves?|(?:is |are )?an? (?:absolute )?must|mandatory",
    // "No experience required" y "as required" no exigen nada
    "(?<!\\bno [^.,;]{0,40})(?<!\\b(?:as|if|when|where) )required",
].join("|");
const MARKS = new RegExp(`(?<![\\p{L}\\p{N}])(?:(${PREFERRED_MARK})|(?:${REQUIRED_MARK}))(?![\\p{L}\\p{N}])`, "giu");

export interface Mark {
    kind: MarkKind;
    start: number;
    end: number;
    /** true si habla de lo que sigue ("se valora Kafka"); false, de lo que viene antes ("Kafka deseable"). */
    leads: boolean;
}

/** Cuánto se mira antes de una marca para saber si abre la frase, y después para saber si le sigue algo. */
const CONTEXT = 12;
const OPENS_CLAUSE = /(?:^|[,;:.([–—-]|(?<!\p{L})(?:y|e|o|and|or|but|pero))\s*$/iu;
const NAMES_SOMETHING = /^\s*[:–—-]?\s*(?!(?:y|e|o|and|or|but|pero|positivamente|mucho)(?!\p{L}))[\p{L}\p{N}.]/iu;

/** Las marcas de obligatorio o deseable que hay en una frase, en orden. */
export function findMarks(sentence: string): Mark[] {
    return Array.from(sentence.matchAll(MARKS), (match) => {
        const start = match.index;
        const end = start + match[0].length;
        const before = sentence.slice(Math.max(0, start - CONTEXT), start);
        // Con el comienzo de la frase a la vista, "^" es el comienzo de verdad; si no, tiene que haber un signo o un nexo
        const opens = start <= CONTEXT ? OPENS_CLAUSE.test(before) : OPENS_CLAUSE.test(`x${before}`);
        return { kind: match[1] === undefined ? "required" : "preferred", start, end, leads: opens && NAMES_SOMETHING.test(sentence.slice(end, end + CONTEXT)) };
    });
}

/** Una frase que termina en dos puntos y lleva una sola clase de marca presenta la lista que sigue: "Valoramos que conozcas:". */
export function introKind(intro: string): MarkKind | null {
    if (intro.length > MAX_LABEL_LENGTH || plainWords(intro).length > MAX_INTRO_WORDS) return null;
    const kinds = new Set(findMarks(intro).map((mark) => mark.kind));
    return kinds.size === 1 ? Array.from(kinds)[0] : null;
}
