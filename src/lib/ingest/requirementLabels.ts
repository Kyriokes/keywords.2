// Los encabezados con los que un aviso presenta lo obligatorio y lo deseable, en castellano y en inglés. Funciones
// puras. Lo escribe quien publica la oferta: todo mira tramos con tope de largo.

/**
 * "mixed": sin clase propia, porque el encabezado junta las dos cosas o no dice si las exige; vale la marca de cada
 * renglón. "other": ya no son requisitos.
 */
export type SectionKind = "required" | "preferred" | "mixed" | "other";

/** Un encabezado más largo que esto es una frase. */
export const MAX_LABEL_LENGTH = 100;
const MAX_CLOSER_WORDS = 8;

/** Un texto corto como palabras sueltas: minúsculas, sin tildes, sin apóstrofos ("we're" → "were") ni signos. */
export function plainWords(text: string): string[] {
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
    who will with would you youll your youve expect require include includes important also succeed stack tech
    success set sets apart thrilled
    adicional adicionales ademas al algunas algunos aptitudes buscado buscada buscamos calificaciones como competencias con condiciones
    conocimiento conocimientos cumplir de deberias debes del deseable deseables deseado deseados diferencial diferenciales e el en es
    esta este incluye importante nos encantaria tecnologico requiere requieren siguiente
    esperamos excluyente excluyentes experiencia experiencias extras habilidades ideal idealmente imprescindible imprescindibles indispensable
    indispensables la las lo los minima minimas minimo minimos necesaria necesarias necesario necesarios necesitamos necesitas
    no o obligatoria obligatorias obligatorio obligatorios opcional opcionales para pedimos perfil persona pero posicion principales
    puesto puntos que quien quienes requerida requeridas requerido requeridos requerimiento requerimientos requerimos requisito
    requisitos rol saber se sera seria si sobre son suma sumamos suman sumara sumaria sumarian te tecnica tecnicas tecnico tecnicos
    tecnologias tener tenes tengas ti tu tus un una valora valorable valorables valorada valorado valoramos valoran valorara
    valoraran valoraremos vos y
`);

const NEGATED =
    /\b(?:no|not|non) (?:(?:es|son|strictly) )?(?:excluyentes?|obligatori[oa]s?|indispensables?|imprescindibles?|necesari[oa]s?|requerid[oa]s?|required|mandatory|essential)\b/g;
const PREFERRED_LABEL =
    /\b(?:nice to haves?|nice if|(?:good|great) (?:to have|if)|would be (?:a )?(?:great|nice|good|ideal|plus|bonus)|(?:would|wed)(?: also)? love|^could have$|preferred|preferabl[ey]|ideally|bonus|plus(?:es)?|desirable|desired|optional|extra (?:credit|points?)|extras|brownie points|stand ?out|sets? you apart|be thrilled|nos encantaria|even better|desead[oa]s?|deseables?|valora(?:n|ra|ran|d[oa]|bles?|mos|remos)?|suma(?:n|ra|ria|rian|mos)?|puntos extra|ideal si|seria ideal|idealmente|opcional(?:es)?|diferencial(?:es)?)\b/;
/** Lo que dice que es obligatorio. Al lado de una de las de arriba, el encabezado mezcla las dos cosas. */
const STRICT_LABEL =
    /\b(?:must|mandatory|required|minimum|basic|essential|excluyentes?|obligatori[oa]s?|indispensables?|imprescindibles?|requerid[oa]s?|minim[oa]s?|necesari[oa]s?|se requieren?)\b/;
const REQUIRED_LABEL =
    /\b(?:requirements?|qualifications?|skills?|skillset|expertise|abilities|requisitos?|requerimientos?|conocimientos?|habilidades|competencias|aptitudes|calificaciones|perfil|buscamos|pedimos|requerimos|(?:que|te) (?:esperamos|necesitamos|necesitas|tenes|tengas|debes|deberias)|sobre (?:vos|ti)|about you|looking for|good fit|(?:ideal|best) candidate|your (?:background|experience|profile))\b|^what (?:you|youll|we|were)\b|^who (?:you|youll)\b|^should have$|^(?:you|youll|youve) (?:are|have|bring|need|will|should|may|might|could)\b|^youve$/;

/** Las que nombran la lista de lo que se pide: al lado de una deseable son la otra mitad ("Requisitos y deseables"). */
const DEMAND_NOUN = /\b(?:requirements?|requisitos?|requerimientos?)\b/;
/** Lo que separa las dos mitades de un encabezado. El guion pegado ("nice-to-have") no. */
const LABEL_PARTS = /[/&+,|()]|\s(?:and|y|e|o|or)\s|\s[-–—]\s/i;

/** true si una parte del encabezado es deseable y otra nombra los requisitos, o las habilidades antes de lo deseable. */
function joinsBoth(label: string): boolean {
    let named = false;
    let demanded = false;
    let preferred = false;
    for (const part of label.split(LABEL_PARTS)) {
        const key = plainWords(part).join(" ").replace(NEGATED, "opcional");
        if (PREFERRED_LABEL.test(key)) {
            if (named) return true;
            preferred = true;
        } else {
            demanded ||= DEMAND_NOUN.test(key);
            named ||= REQUIRED_LABEL.test(key) && !preferred;
        }
    }
    return preferred && demanded;
}

/** El stack a secas dice con qué trabajan, no si lo piden. */
const PLAIN_STACK = /^(?:(?:the|our|tech|technical|technology|nuestro|el) )*stack(?: tecnologico)?$/;

/** Lo que nombra otra sección del aviso, solo o seguido de "de", "y", "at"… */
const OTHER_NOUN =
    "(?:benefits?|perks?|compensation|salary|pay|remuneration|responsibilit(?:y|ies)|duties|tasks|culture|values|mission|vision|team|company|process|offer|location|schedule|hours|conditions|role|job|position|opportunity|description|details|overview|summary|" +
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

/** Subtítulos que ordenan los requisitos por tema. */
const TOPIC =
    /^(?:(?:technical|soft|hard|other|otros|otras|habilidades|skills) )?(?:front ?end|back ?end|full ?stack|mobile|data|databases?|datos|bases? de datos|cloud|nube|devops|infra(?:structure|estructura)?|testing|qa|tools?|tooling|herramientas|tecnologias|technolog(?:y|ies)|(?:programming )?languages?|lenguajes(?: de programacion)?|frameworks?|libraries|librerias|idiomas?|ingles|english|education|educacion|formacion|estudios|experience|experiencia|skills|technical|tecnic[oa]s?|personales|blandas|soft|hard|security|seguridad|architecture|arquitectura|general(?:es)?|others?|otr[oa]s)$/;

/** Qué sección abre un encabezado, sin los dos puntos ni lo que sigue; null si no se reconoce como encabezado. */
export function headingKind(label: string): SectionKind | null {
    if (label.length > MAX_LABEL_LENGTH) return null;
    const words = plainWords(label);
    if (words.length === 0) return null;
    if (PLAIN_STACK.test(words.join(" "))) return "mixed";
    if (words.every((word) => HEADING_WORDS.has(word))) {
        const key = words.join(" ").replace(NEGATED, "opcional");
        const preferred = PREFERRED_LABEL.test(key);
        const strict = STRICT_LABEL.test(key);
        if (preferred) return strict || joinsBoth(label) ? "mixed" : "preferred";
        if (strict || REQUIRED_LABEL.test(key)) return "required";
    }
    return words.length <= MAX_CLOSER_WORDS && OTHER_LABEL.test(words.join(" ")) ? "other" : null;
}

/** true si la frase empieza otra parte del aviso ("Ofrecemos un ambiente…", "Somos una empresa…"). */
export const opensOtherPart = (sentence: string) => OTHER_SENTENCE.test(`${plainWords(sentence.slice(0, MAX_LABEL_LENGTH)).join(" ")} `);

/** "topic", un subtítulo por tema ("Backend"); "unknown", un renglón corto que podría ser un título ("Core values"); null si es una frase. */
export function titleShape(line: string): "topic" | "unknown" | null {
    if (line.length > MAX_LABEL_LENGTH || /[.,;]$/.test(line)) return null;
    const words = plainWords(line);
    if (words.length === 0 || words.length > MAX_CLOSER_WORDS) return null;
    return TOPIC.test(words.join(" ")) ? "topic" : "unknown";
}
