// Qué dice el mail de la empresa: un rechazo, una entrevista, una oferta… Se reconoce con reglas propias, sin IA: el
// texto no sale de donde se lo analiza. Puro, y con costo lineal porque el mail lo escribe un tercero. Solo propone:
// el usuario confirma o corrige. La idea de mirar el contexto de cada frase (negaciones, condiciones, lo citado) sale
// de career-ops (reply-matcher.mjs e invite-match.mjs); las frases son de acá.
import { LIMITS } from "@/lib/validation";
import { fold, sentencesOf, stripQuoted, type Sentence } from "./replyText";

export { matchReply } from "./replyMatch";

/** ACTION: piden algo (una prueba, datos, un formulario). RECEIPT: acuse automático. UNKNOWN: decide el usuario. */
export type ReplyKind = "INTERVIEW" | "REJECTION" | "OFFER" | "ACTION" | "RECEIPT" | "UNKNOWN";

/** Lo que se puede encontrar en una frase. LATER_INTERVIEW, SOFT_REJECTION y THANKS solo pesan si no hay algo más claro. */
type Signal = "REJECTION" | "SOFT_REJECTION" | "OFFER" | "INTERVIEW" | "LATER_INTERVIEW" | "ACTION" | "RECEIPT" | "THANKS";

/** Hasta `max` palabras en el medio. No cruza comas ni puntos. */
const gap = (max: number) => `(?:[\\w'-]+ ){0,${max}}`;
const anyOf = (...patterns: string[]) => new RegExp(`\\b(?:${patterns.join("|")})`, "g");

// Las frases van sin acentos y en minúsculas, como las deja `fold`.

const MEETING_ES = "(?:entrevista|llamad[ao]|charla|reunion|videollamada|videoconferencia|call(?! center)|encuentro|meet(?:ing)?)\\b";
const MEETING_EN = "(?:interview|call(?! cent)|chat|conversation|meeting|screening|phone screen|zoom)\\b";
const CANDIDATE_ES = "(?:candidat\\w+|perfil\\w*|postulante\\w*|finalistas?)";
const CANDIDATE_EN = "(?:candidates?|applicants?|profiles?)\\b";
const JOB_ES = "(?:puesto|posicion|vacante|cargo|rol|busqueda|convocatoria)";
const JOB_EN = "(?:position|role|vacancy|job|opening)";

/** Lo que puede ir entre el "no" y el verbo. Con cualquier palabra, "no hubo cambios y seguimos con tu perfil" sería un rechazo. */
const NO = "no (?:(?:vamos|vas|va|a|podemos|podremos|pudimos|podras|poder|hemos|has|ha|podido|te|se|lo|la|le|fuiste|fue|sido|quedaste|quedo|resultaste|resulto|resultado|pasaste) ){0,4}";
/** Palabras entre el puesto y lo que le pasó, sin un "no" en el medio: "la búsqueda todavía no fue cubierta". */
const YES_GAP = "(?:(?!(?:no|not|never|todavia|aun|yet) )[\\w'-]+ ){0,8}";

const REJECTION = anyOf(
    // Siguen con otras personas
    // Con "personas" solo en plural: "seguís con otra persona del equipo" es la etapa siguiente
    `(?:avan[zc]|continu|segui|sigui|proseg)\\w* ${gap(4)}con (?:el perfil de )?(?:(?:otr[oa]s?|un[oa]?) ${gap(2)}${CANDIDATE_ES}|otras personas\\b)`,
    `(?:elegimos|eligio|eligieron|elegido|seleccionamos|seleccionado|optamos|optado|decidimos|incorporamos|incorporado) (?:a |por )?(?:(?:otr[oa]s?|un[oa]) ${gap(2)}${CANDIDATE_ES}|otras? personas?\\b)`,
    `ofrec\\w+ a (?:otr[oa]|un[oa]) ${gap(1)}(?:${CANDIDATE_ES}|persona\\b)`,
    `(?:mov|proceed|progress|continu|go|advanc)\\w* (?:forward |ahead )?with (?:an|a|the)?(?:other| ?different| ?stronger) ${gap(3)}${CANDIDATE_EN}`,
    `(?:selected|chosen|chose|hired|pursu\\w+) (?:an)?other ${gap(3)}${CANDIDATE_EN}`,
    `offered (?:the|this) ${JOB_EN} to (?:another|someone)`,
    "(?:go|going|went|gone) (?:in|with) a different direction\\b",
    `other candidates were ${gap(2)}(?:closer|better|stronger)\\b`,
    "(?:go|going|went|gone) with someone else\\b",
    // No siguen con vos
    `(?:decidimos|decidio|decidieron|decidido|vamos a|podemos|podremos) no (?:avanzar|continuar|seguir|proseguir)\\b`,
    `no vamos a (?:poder )?(?:avanzar|continuar|seguir adelante)\\b`,
    `${NO}(?:avanz|avanc|continu|prosegu|prosig|segui|sigui)\\w* ${gap(4)}(?:postulacion|candidatura|proceso|perfil|vos|contigo|usted|solicitud|aplicacion|etapa|instancia|${JOB_ES})`,
    `${NO}(?:pre)?(?:seleccionad|elegid)[oa]\\b`,
    `(?:tu|su) (?:perfil|candidatura|postulacion|experiencia|solicitud) no (?:se ajusta|coincide|encaja|se alinea|cumple|reune|califica|es compatible|es (?:el|lo) que|avanz\\w*|continu\\w*|sigue|seguira|(?:ha )?prosper\\w*)`,
    `(?:quedaste|quedas|has quedado) (?:afuera|fuera)\\b`,
    `(?:(?:fue|ha sido|fuiste|quedaste|quedo) (?:rechazad|desestimad|descartad)[oa]|hemos (?:rechazado|desestimado|descartado) (?:tu|su))\\b`,
    `not (?:to |be |been )?(?:able to )?(?:(?:mov|proceed|progress|continu|advanc)\\w*\\b(?! to\\b)|tak\\w* your ${gap(2)}further\\b)`,
    `(?:won't|can't|cannot|couldn't|unable to) (?:be )?(?:mov|proceed|progress|continu|advanc)\\w*`,
    `(?:not|weren't|wasn't) (?:been |be )?(?:selected|shortlisted|chosen|successful(?! in))\\b`,
    `(?:not|won't|unable|cannot|can't) ${gap(3)}(?:offer|invite) you\\b`,
    `(?:application|candidacy|submission) ${gap(6)}unsuccessful\\b`,
    "(?:that you were|you have been|you've been) unsuccessful\\b",
    `(?:not|isn't|aren't|wasn't|weren't) (?:quite )?(?:a|the|an) (?:\\w+ )?(?:match|fit)\\b`,
    // El puesto ya no está
    `${JOB_ES} ${YES_GAP}(?:cubiert|cancelad|cerrad)[oa]\\b`,
    `(?:cubrimos|cancelamos|cerramos) ${gap(2)}${JOB_ES}`,
    `(?:${JOB_ES} (?:ya )?se (?:cubrio|cancelo|cerro)|se (?:cubrio|cancelo|cerro) ${gap(2)}${JOB_ES})\\b`,
    `${JOB_EN} ${YES_GAP}(?:filled|closed|cancell?ed|no longer (?:available|open))\\b`,
    `(?:have|'ve|has|already|been) filled (?:the|this|our) ${gap(2)}${JOB_EN}\\b`,
    // Lo dicen de entrada
    `(?:lamentamos|lamento|sentimos|siento) (?:mucho )?(?:tener que )?(?:informar|comunicar|decir|contar|avisar)\\w*`,
    `regret to (?:inform|let|tell|advise)`
);
/** Palabras de un rechazo que también abren un "lamentablemente tenemos que cambiar el horario". */
const SOFT_REJECTION = anyOf(
    "unfortunately\\b", "sadly\\b", "lamentablemente\\b", "desafortunadamente\\b", "por desgracia\\b", "lamentamos\\b",
    `exitos ${gap(4)}(?:busqueda|futuro|carrera|profesional\\w*)`,
    `wish you ${gap(7)}(?:search|future|career|endeavou?rs?)\\b`
);
/** Lo que se lamenta es otra cosa: un cambio de horario, una demora, un archivo que no abre, no poder responder a todos. */
const SOMETHING_ELSE =
    /reprogram|reschedul|postpon|posterg|demor|retras|delay|todavia|\baun\b|\bstill\b|archivo|adjunto|attachment|\bfile\b|\blink\b|\benlace\b|individual|a tod[oa]s|every (?:applicant|candidate)|everyone|all applicants/;
const REGRET = /^(?:lament|sent|sient|regret)/;

const OFFER = anyOf(
    `(?:ofrecerte|ofrecerle|te ofrecemos|le ofrecemos) ${gap(3)}(?:puesto|posicion|vacante|cargo|rol|contrato|trabajo|empleo)\\b`,
    "carta[ -]oferta\\b",
    "oferta formal\\b",
    `(?:hacerte|hacerle|hacemos|llegar|enviarte|enviamos|envio|adjunto|adjuntamos|comparto|compartimos) ${gap(3)}(?:propuesta (?:economica|formal|laboral|salarial|de contratacion)|oferta(?! de trabajo| laboral| de empleo))\\b`,
    `(?:fuiste|quedaste|resultaste|has sido) (?:\\w+ )?seleccionad[oa] para (?:el |la |ocupar |cubrir )${gap(1)}(?:puesto|posicion|vacante|cargo|rol)\\b`,
    `(?:queremos|gustaria|decidimos|encantaria) ${gap(2)}(?:contratarte|incorporarte|sumarte (?:al|a nuestro) (?:equipo|staff)|que te sumes al)`,
    "bienvenid[oa] al equipo\\b",
    `(?:offer|offering|extend|extending) you ${gap(3)}(?:${JOB_EN}|offer|employment|contract)\\b`,
    `(?:extend|extending|make|making|present) (?:you )?(?:an|the|our|a) ${gap(2)}offer\\b`,
    "offer letter\\b",
    `sign ${gap(3)}offer\\b`,
    "you got the job\\b",
    "offer of employment\\b",
    "(?:formal|written|official) (?:job )?offer\\b",
    "welcome to the team\\b"
);

const INTERVIEW = anyOf(
    `(?:coordin(?!ador|acion)|agend|concret|pact|reprogram)\\w* ${gap(5)}${MEETING_ES}`,
    `(?:programar|programamos|programemos|programaremos|organizar|organizamos|organicemos) ${gap(5)}${MEETING_ES}`,
    `(?:tener|tengamos|mantener|hacer|realizar|avanzar con|pasar a|ofrecerte|proponerte) (?:la|una|un|el|nuestra) ${gap(2)}${MEETING_ES}`,
    `(?:invit|convoc|cit)(?:arte|arlo|arla|amos|o|aremos) a ${gap(4)}${MEETING_ES}`,
    `(?:invitacion|convocatoria|citacion) a ${gap(2)}${MEETING_ES}`,
    `(?:entrevista|llamada|reunion|charla) ${gap(7)}(?:confirmad|agendad|programad|reprogramad|coordinad)[oa]\\b`,
    `te esperamos ${gap(6)}(?:entrevista|a las|oficinas?)\\b`,
    `(?:gustaria|queremos|quisiera|quisieramos|encantaria|queria|queriamos|quiero|podemos|podes|podrias|podriamos|bien que|bien si|parece si) ${gap(3)}(?:conversar|conversemos|charlar|charlemos|charlamos|hablar|hablemos|hablamos|conocerte|conocerlo|conocerla|entrevistarte|reunirnos|juntarnos)\\b`,
    `(?:un rato|un momento|unos minutos|tiempo) ${gap(3)}para (?:conversar|charlar|hablar|una (?:llamada|charla))\\b`,
    `(?:siguiente|proxim[oa]) (?:etapa|paso|instancia|ronda) ?(?:es|sera|:)? ${gap(3)}entrevista\\b`,
    `next (?:up|stage|step|round) ?(?:is|will be|:)? ${gap(3)}${MEETING_EN}`,
    `confirmamos (?:la|tu|su|nuestra) ${gap(1)}(?:entrevista|reunion|llamada)\\b`,
    "que nos (?:juntemos|reunamos|veamos)\\b",
    `(?:move|change|push) (?:our|your|the) ${gap(1)}(?:interview|call|chat)\\b`,
    "set you up with\\b",
    "when are you (?:available|free)\\b",
    `disponibilidad (?:horaria|tenes|tendrias|tienes|tiene|entre|esta semana|la semana|para (?:una|la|coordinar|conversar|hablar|charlar|reunir\\w*|agendar))\\b`,
    `(?:schedul|arrang|reschedul|coordinat(?!or|ion))\\w* ${gap(5)}${MEETING_EN}`,
    `(?:set(?:ting)? up|book|organi[sz]e|hop on|jump on|get on) ${gap(5)}${MEETING_EN}`,
    `(?:like|love|want|wanted|happy|keen|hoping|excited|glad) (?:for you )?to ${gap(3)}(?:chat|speak|talk|meet|interview|connect|have an? ${gap(2)}${MEETING_EN})`,
    `invite you (?:to|for) ${gap(4)}(?:${MEETING_EN}|next (?:round|stage|step)\\b)`,
    `invitation to ${gap(2)}interview\\b`,
    "interview invitation\\b",
    `interview ${gap(7)}(?:confirmed|scheduled|booked)\\b`,
    `your ${gap(2)}interview (?:is|will be|on|at|has been)\\b`,
    "(?:pick|choose|select|find|book) a (?:time|slot|date)\\b",
    `(?:up|available|free|time|times|slots?) for an? ${gap(2)}${MEETING_EN}`,
    "are you (?:available|free) (?:\\w+ )?(?:on|for|this|next|tomorrow|at)\\b",
    "your availability (?:look|for (?:an?|the|next|this)|next|this|on)\\b",
    "(?:meet\\.google|zoom|teams\\.microsoft|calendly|cal)\\.(?:com|us)/\\w"
);

const TASK_ES =
    "(?:formulario|prueba|test|desafio|challenge|ejercicio|cuestionario|evaluacion|assessment|video|documentacion|documentos?|datos|referencias|preguntas|cv actualizado|pretension|remuneracion|portfolio|dni|cuil)\\b";
const TASK_EN =
    "(?:forms?|assessment|test|challenge|exercise|questionnaire|assignment|questions|solution|references|documents?|documentation|portfolio|salary|work samples?|updated (?:resume|cv))\\b";

const ACTION = anyOf(
    // Imperativo, infinitivo o "que completes": "el formulario que completaste" no pide nada
    `(?:complet(?:a|ar|arlo|es|e|en|alo)|envi(?:a|anos|enos|ar|arnos|es|e|en|ame|eme)|mand(?:a|anos|ar|arnos|es|ame)|respond(?:e|enos|er|ernos|as|eme)|contest(?:a|anos|ar|es)|llen(?:a|ar|es)|realiz(?:a|ar|es)|resolver|resolve|resuelvas|hacer|hace|hagas|carg(?:a|ar)|cargues|adjunt(?:a|anos|ar|es)|pas(?:anos|arnos|ame)|compart(?:i|inos|ir|irnos|as)) ${gap(6)}${TASK_ES}`,
    `(?:enviaremos|enviarte|te envio|te enviamos|te mando|te mandamos|te paso|te comparto) ${gap(3)}(?:prueba|desafio|challenge|test|formulario|ejercicio|cuestionario)\\b`,
    `(?:indic|cont|pas|dec|compart|confirm)\\w* ${gap(3)}(?:pretension|expectativa|remuneracion|fecha de ingreso)`,
    `(?:necesit\\w+|pedimos|pido|podrias|podes|por favor) ${gap(3)}(?:mand|envi|compart|pas)\\w* (?:tu|su|el) cv\\b`,
    `cuanto ${gap(4)}(?:ganar|cobrar)\\b`,
    "cuando (?:podrias|podes|puedes|podria) (?:empezar|comenzar|ingresar|incorporarte)\\b",
    `cual (?:es|seria) (?:tu|su) ${gap(1)}(?:pretension|expectativa|remuneracion)`,
    `(?:complete|fill out|fill in|submit|send|provide|share|return|upload|take|finish|answer) ${gap(6)}${TASK_EN}`,
    `(?:what are|let us know|tell us|share) your ${gap(1)}(?:salary|compensation) expectations?`,
    `(?:confirm|verify) your (?:email|e-mail|address)`,
    `next step ?(?:is|will be|:)? ${gap(4)}(?:assessment|test|challenge|exercise|questionnaire|assignment)\\b`,
    `do you (?:require|need) ${gap(3)}sponsorship\\b`,
    "action (?:required|needed)\\b",
    "accion requerida\\b"
);

const RECEIPT = anyOf(
    `(?:recibimos|hemos recibido|recibi) (?:correctamente )?(?:tu|su) (?:postulacion|cv|candidatura|aplicacion|solicitud|curriculum)`,
    `(?:postulacion|candidatura|solicitud) ${gap(5)}(?:fue|ha sido|se) ${gap(1)}(?:recibi|envi|registr)\\w*`,
    `(?:received|got|have) your (?:application|resume|cv|submission)\\b`,
    `application ${gap(3)}(?:received|submitted)\\b`
);
const THANKS = anyOf(
    `gracias por (?:postularte|postularse|aplicar|tu postulacion|su postulacion|tu interes|su interes|(?:enviar|mandar)\\w* (?:tu|su) (?:cv|curriculum))`,
    `(?:evaluaremos|analizaremos|revisaremos) (?:tu|su) (?:perfil|postulacion|candidatura|cv)`,
    `(?:thank you|thanks)(?: \\w+){0,2} for (?:applying|your application|your interest|submitting)`
);

// El contexto de cada frase encontrada

/** Lo que solo pasa si eligen a la persona: "si tu perfil avanza", "if selected", "en caso de que…". */
const IF_SELECTED = new RegExp(
    `\\b(?:${[
        `si (?!bien\\b)${gap(8)}(?:perfil|candidatura|postulacion|cv|curriculum|avanz(?:as|a|aras|ara|ases|es)|(?:pre)?seleccion\\w*|elegid[oa]|coincid\\w*|encaj\\w*|calific\\w*|cumpl\\w*|consideramos|creemos|noticias|novedades|contactamos|comunicamos|escribimos)`,
        `(?:en )?caso de ${gap(5)}(?:perfil|candidatura|postulacion|avanz\\w*|(?:pre)?seleccion\\w*|elegid[oa]|coincid\\w*|encaj\\w*|quedar|interes)`,
        "de (?:avanzar|resultar|(?:ser|quedar) (?:pre)?(?:seleccionad|elegid)[oa])",
        `if ${gap(5)}(?:selected|shortlisted|successful|chosen|qualif\\w*|match\\w*|fit|suitable|profile|background|experience|skills|candidacy|hear|heard)`,
        "if (?:we (?:feel|think|believe|decide|determine|see|find)|there)",
        `should (?:your|there|you ${gap(3)}(?:selected|shortlisted|successful|chosen))`,
        "in (?:case|the event) (?:that )?(?:you|your|we|there)",
    ].join("|")})\\b`
);
/** Lo que se cuenta de los candidatos en general. Un rechazo también habla de ellos: ahí no vale. */
const ABOUT_CANDIDATES =
    /\b(?:candidat\w+|postulantes|personas|perfiles|quienes) (?:que )?(?:[\w'-]+ ){0,3}(?:(?:pre)?seleccionad|elegid|avancen|cumplan)|\b(?:selected|shortlisted|successful|qualified) (?:candidates|applicants)|\b(?:candidates|applicants|those) (?:who|that|whose)\b/;
/** Cortan el alcance de una condición: "no avanzamos, pero si surge otra búsqueda…". */
const CONTRAST = /\b(?:pero|sin embargo|no obstante|but|however|y si|and if)\b/g;
const CLAUSE_END = /[,;:()—–]|\b(?:pero|but|y|and|hasta que|until|unless)\b/g;
/** Parecen negaciones y no lo son. */
const FALSE_NEGATION = /por que no|why not|why don't(?: we)?|no solo|not only|no dudes en|don't hesitate to|no te olvides de|don't forget to/g;
const NEGATION = /\b(?:no|not|nunca|never|sin|without|unable|cannot|tampoco|ni|nor|neither|\w+n't)\b/;
/** Una negación que es una decisión: "no vamos a coordinar una entrevista" sí es un rechazo; "no hace falta", no. */
const DECIDED_NOT = /\b(?:will not (?!be able)|won't (?!be able)|decided not|no vamos a|decidimos no)/;
const NOT_YET = /\b(?:todavia|aun|still|yet)\b/;
const PLAIN_IF = /\b(?:si(?! bien\b)|if|unless|whether)\b/;
const UNTIL = /^[^,.;]{0,60}\b(?:until|unless|without|hasta|sin(?! embargo\b| duda\b))\b/;
/** "Gracias por coordinar la entrevista": ya pasó. */
const GRATITUDE = /\b(?:gracias por|agradec\w*|thank\w*(?: you)?(?: so much)? for|appreciate)\b/;
const WISH = /gustaria|queremos|quisiera|encantaria|like to|love to|want to/;
/** La entrevista viene después de otra cosa, o la va a coordinar alguien más adelante. */
const LATER =
    /\b(?:una vez que|despues|luego|posteriormente|mas adelante|cuando|once|after that|afterwards|later)\b.*(?:remos\b|\bvamos a\b|\bwill\b|'ll\b)|\b(?:contact|comunic)\w*|pon\w* en contacto|\b(?:reach out|(?:be|get) in touch|hear from)\b/;
/** "Happy to chat if you have any questions" no es una invitación. */
const JUST_IN_CASE = /\b(?:any|have) (?:[\w'-]+ )?questions\b|\bdudas?\b|\bconsultas?\b/;
/** Lo hace la empresa, no el usuario: "we will share your portfolio", "vamos a completar la evaluación". */
const COMPANY_DOES = /(?:\bwe|'ll|\bwill|\bvamos a|\bva a|\bvan a|\bpodremos)\s*$/;

const lastAfter = (text: string, separator: RegExp) => {
    let start = 0;
    for (const match of text.matchAll(separator)) start = match.index + match[0].length;
    return text.slice(start);
};
const firstBefore = (text: string, separator: RegExp) => {
    const [match] = text.matchAll(separator);
    return match ? text.slice(0, match.index) : text;
};

interface Context {
    before: string;
    after: string;
    /** Lo anterior dentro de la misma oración simple. */
    clause: string;
}

function* occurrences(pattern: RegExp, sentence: string): Generator<Context & { match: string }> {
    for (const { 0: match, index } of sentence.matchAll(pattern)) {
        const before = sentence.slice(0, index);
        yield { match, before, after: sentence.slice(index + match.length), clause: lastAfter(before, CLAUSE_END) };
    }
}

const isNegated = ({ clause }: Context) => NEGATION.test(clause.replace(FALSE_NEGATION, " "));

/** Si depende de que elijan a la persona. La condición puede venir antes o después: "coordinaremos… si avanzás". */
const dependsOnSelection = ({ before, after }: Context, match: string, sentence: string) =>
    IF_SELECTED.test(lastAfter(before, CONTRAST) + match) || IF_SELECTED.test(firstBefore(after, CONTRAST)) || ABOUT_CANDIDATES.test(sentence);

const isFirmRejection = (context: Context & { match: string }) => {
    const { before, after, clause, match } = context;
    if (IF_SELECTED.test(lastAfter(before, CONTRAST)) || PLAIN_IF.test(clause) || UNTIL.test(after)) return false;
    // "Todavía no avanzamos con la búsqueda" es una demora
    if (/^(?:no|not)\b/.test(match) && NOT_YET.test(clause)) return false;
    // "No quedaste descartado": la frase encontrada ya trae su propia negación solo si empieza con ella
    return /\bno\b|^not\b|n't\b|^unable|^cannot/.test(match) || !isNegated(context);
};

/** Las frases larguísimas se miran de a pedazos: el costo de mirar el contexto crece con el cuadrado del largo. */
const CHUNK_CHARS = 600;

function signalsOf({ text, isSubject }: Sentence): Set<Signal> {
    const found = new Set<Signal>();
    const folded = fold(text);
    for (let start = 0; start < folded.length; start += CHUNK_CHARS) {
        const sentence = folded.slice(start, start + CHUNK_CHARS);

        for (const context of occurrences(REJECTION, sentence)) {
            if (!isFirmRejection(context)) continue;
            // "Lamento avisarte que hay que mover la entrevista" no rechaza a nadie
            if (REGRET.test(context.match) && (SOMETHING_ELSE.test(sentence) || /entrevista|interview/.test(sentence))) continue;
            found.add("REJECTION");
        }
        for (const context of occurrences(SOFT_REJECTION, sentence)) {
            if (isFirmRejection(context) && !SOMETHING_ELSE.test(sentence)) found.add("SOFT_REJECTION");
        }
        for (const context of occurrences(OFFER, sentence)) {
            if (dependsOnSelection(context, context.match, sentence)) continue;
            // "Unable to offer you the position", "no podemos ofrecerte el puesto"
            if (!isNegated(context)) found.add("OFFER");
            else if (!NOT_YET.test(context.clause)) found.add("REJECTION");
        }
        for (const context of occurrences(INTERVIEW, sentence)) {
            if (dependsOnSelection(context, context.match, sentence) || JUST_IN_CASE.test(sentence)) continue;
            if (isNegated(context)) {
                if (DECIDED_NOT.test(context.clause)) found.add("REJECTION");
            } else if (GRATITUDE.test(context.clause) && !WISH.test(context.clause + context.match)) continue;
            else found.add(LATER.test(sentence) && !WISH.test(sentence) ? "LATER_INTERVIEW" : "INTERVIEW");
        }
        for (const context of occurrences(ACTION, sentence)) {
            if (!dependsOnSelection(context, context.match, sentence) && !isNegated(context) && !COMPANY_DOES.test(context.before)) found.add("ACTION");
        }
        if (sentence.search(RECEIPT) !== -1) found.add("RECEIPT");
        if (sentence.search(THANKS) !== -1) found.add("THANKS");
        // "Asunto: Entrevista Backend". Con "Re:" el tema puede ser una que ya pasó
        if (isSubject && /\b(?:entrevista|interview)\b/.test(sentence) && !/^(?:re|rv|fwd?) ?:/.test(sentence)) found.add("LATER_INTERVIEW");
    }
    return found;
}

/** Además del rechazo, la invitación es por otro puesto o viene como contrapartida: puede ser una puerta abierta. */
const OTHER_JOB = /\b(?:otr[oa]s?|(?:an)?other|different)\b(?! (?:[\w'-]+ )?(?:candidat|perfil|postulante|persona|applicant|people|person))/;
const OPENS_WITH_CONTRAST = /^(?:sin embargo|pero|de todos modos|igualmente|however|but|that said)\b/;
const LATER_ON = /futur|mas adelante|keep in touch|stay in touch|en contacto|feedback|devolucion/;
const isOpenDoor = (text: string) => {
    const folded = fold(text);
    return (OTHER_JOB.test(folded) || OPENS_WITH_CONTRAST.test(folded)) && !LATER_ON.test(folded);
};

/** Una pregunta de verdad: "¿Cómo sigue?" y "¿Tenés dudas?" son títulos de un mail automático. */
const isQuestion = (text: string) => text.includes("?") && !/duda|pregunta|question|como sigue|que sigue|next/.test(fold(text));

const MAX_EVIDENCE = 3;

/**
 * Qué tipo de respuesta es, con las frases que lo dicen. Si hay señales mezcladas gana el rechazo, después la oferta,
 * la entrevista, el pedido y el acuse. Un rechazo que además invita a hablar de otro puesto queda en UNKNOWN.
 */
export function classifyReply(text: string): { kind: ReplyKind; evidence: string[] } {
    const sentences = sentencesOf(stripQuoted(text)).map((sentence) => ({ text: sentence.text, signals: signalsOf(sentence) }));
    const withSignal = (...signals: Signal[]) =>
        sentences.filter((sentence) => signals.some((signal) => sentence.signals.has(signal))).map((sentence) => sentence.text);
    const has = (signal: Signal) => sentences.some((sentence) => sentence.signals.has(signal));
    const result = (kind: ReplyKind, ...signals: Signal[]) => ({ kind, evidence: [...new Set(withSignal(...signals))].slice(0, MAX_EVIDENCE) });

    if (has("REJECTION")) {
        return withSignal("INTERVIEW").some(isOpenDoor) ? result("UNKNOWN", "REJECTION", "INTERVIEW") : result("REJECTION", "REJECTION");
    }
    if (has("OFFER")) return result("OFFER", "OFFER");
    if (has("INTERVIEW")) return result("INTERVIEW", "INTERVIEW");
    if (has("ACTION")) return result("ACTION", "ACTION");
    if (has("LATER_INTERVIEW") && !has("RECEIPT") && !has("THANKS")) return result("INTERVIEW", "LATER_INTERVIEW");
    if (has("SOFT_REJECTION")) return result("REJECTION", "SOFT_REJECTION");
    if (has("RECEIPT")) return result("RECEIPT", "RECEIPT", "THANKS");
    // Un "gracias por postularte" con una pregunta lo escribió una persona
    if (has("THANKS") && !sentences.some((sentence) => isQuestion(sentence.text))) return result("RECEIPT", "THANKS");
    return { kind: "UNKNOWN", evidence: [] };
}

/**
 * Lo que se propone guardar de la respuesta, hasta LIMITS.followUpNote caracteres: las frases que hicieron reconocer
 * el tipo o, si no hay, el comienzo del mail limpio. El usuario lo ve y lo edita antes.
 */
export function summarizeReply(text: string, evidence: string[]): string {
    const summary = (evidence.length > 0 ? evidence : sentencesOf(stripQuoted(text)).filter(({ isSubject }) => !isSubject).map((sentence) => sentence.text)).join(" ");
    if (summary.length <= LIMITS.followUpNote) return summary;
    const cut = summary.slice(0, LIMITS.followUpNote - 1);
    const lastSpace = cut.lastIndexOf(" ");
    // Un emoji partido al medio no se guarda
    return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut.replace(/[\uD800-\uDBFF]$/, "")).trimEnd()}…`;
}
