// Las frases con las que `classifyReply` reconoce el mail de la empresa. Hay de dos clases: las firmas, que tienen que
// ser inequívocas porque deciden el tipo, y las dudas, que pueden ser amplias porque a lo sumo hacen decir "no sé". Ante
// la duda de dónde va una, va con las dudas.
//
// Van sin acentos y en minúsculas, como las deja `fold`.

/** Hasta `max` palabras en el medio. No cruza comas ni puntos. */
const gap = (max: number) => `(?:[\\w'-]+ ){0,${max}}`;
const anyOf = (...patterns: string[]) => new RegExp(`\\b(?:${patterns.join("|")})`, "g");
const oneOf = (...patterns: string[]) => new RegExp(`\\b(?:${patterns.join("|")})`);

const MEETING_ES = "(?:entrevista|llamad[ao]|charla|reunion|videollamada|videoconferencia|call(?! center)|encuentro|meet(?:ing)?)\\b";
const MEETING_EN = "(?:interview|call(?! cent)|chat|conversation|meeting|screening|phone screen|zoom)\\b";
const CANDIDATE_ES = "(?:candidat\\w+|perfil\\w*|postulante\\w*|finalistas?)";
const CANDIDATE_EN = "(?:candidates?|applicants?|profiles?)\\b(?! (?:interview|call|screening|experience))";
const JOB_ES = "(?:puesto|posicion|vacante|cargo|rol|busqueda|convocatoria)";
const DAY_ES = "(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)\\b";
const JOB_EN = "(?:position|role|vacancy|job|opening)";
const SOMEONE_ES = `(?:otr[oa]s? ${gap(2)}${CANDIDATE_ES}|otras? personas?\\b(?! del equipo)|alguien\\b)`;

// --- Frases firmes ---

/** Lo que puede ir entre el "no" y el verbo. Con cualquier palabra, "no hubo cambios y seguimos con tu perfil" sería un rechazo. */
const NO = "no (?:(?:vamos|vas|va|a|podemos|podremos|pudimos|podras|poder|hemos|has|ha|podido|te|se|lo|la|le|fuiste|fue|sido|quedaste|quedo|resultaste|resulto|resultado|pasaste) ){0,4}";
/** Palabras entre el puesto y lo que le pasó, sin un "no" en el medio: "la búsqueda todavía no fue cubierta". */
const YES_GAP = "(?:(?!(?:no|not|never|todavia|aun|yet) )[\\w'-]+ ){0,8}";

export const REJECTION = anyOf(
    // Eligieron a otra persona
    `(?:avan[zc]|continu|segui|sigui|proseg)\\w* ${gap(4)}con (?:el perfil de )?(?:${SOMEONE_ES}|un[oa]? ${gap(2)}${CANDIDATE_ES}|candidat[oa]s (?:cuy|que|con|mas)\\w*)`,
    `(?:elegimos|eligio|eligieron|elegido|seleccionamos|seleccionado|contratamos|contratado|contrataron|decidimos|decidio|decidieron|incorporamos|incorporado) (?:a |por )?${SOMEONE_ES}`,
    `(?:optamos|optado|optaron|opto|apostar|apostado|apostamos|decidido|inclinamos|inclinado) por (?:${SOMEONE_ES}|(?:un[oa]? |el )?${gap(1)}${CANDIDATE_ES})`,
    `quedo ${gap(2)}(?:otra persona|otr[oa] ${CANDIDATE_ES})`,
    `ofrec\\w+ a (?:otr[oa]|un[oa]) ${gap(1)}(?:${CANDIDATE_ES}|persona\\b)`,
    `(?:mov|proceed|progress|continu|go|went|gone|advanc)\\w* (?:forward |ahead )?with (?:(?:an?|another|other|different|stronger) ${gap(3)}${CANDIDATE_EN}|other ${CANDIDATE_EN}|candidates (?:who|whose|that|with)\\b|someone\\b|another person\\b)`,
    `(?:selected|chosen|chose|hired|pursu\\w+|picked) (?:(?:an)?other ${gap(3)}${CANDIDATE_EN}|someone\\b|somebody\\b|a different candidate\\b)`,
    `offered (?:the|this) ${JOB_EN} to (?:another|someone)`,
    "(?:go|going|went|gone) (?:in|with) (?:a different|another) direction\\b",
    `other candidates were ${gap(2)}(?:closer|better|stronger)\\b`,
    // No siguen con vos
    "(?:decidimos|decidio|decidieron|decidido|vamos a|podemos|podremos) no (?:avanzar|continuar|seguir|proseguir)\\b",
    "no vamos a (?:poder )?(?:avanzar|continuar|seguir adelante)\\b",
    // "No pudimos avanzar con el proceso" es una demora: tiene que hablar del usuario
    `${NO}(?:avanz|avanc|continu|prosegu|prosig|segui|sigui)\\w* ${gap(4)}(?:postulacion|candidatura|perfil|vos|contigo|usted|solicitud|aplicacion|(?:tu|su) proceso)\\b`,
    `no (?:avanzaremos|continuaremos|seguiremos|proseguiremos) ${gap(3)}proceso\\b`,
    `no (?:vas a |has |podras )?(?:avanz(?:as|aste|aras|ar|ado)|continu(?:as|aste|aras|ar|ado)|segui(?:s|ste|ras|r|do)) ${gap(4)}(?:proceso|etapa|instancia|${JOB_ES})\\b`,
    `${NO}(?:pre)?(?:seleccionad|elegid)[oa]\\b`,
    `no quedaste(?= (?:para|en) (?:el|la|este|esta)\\b|\\s*(?:[^\\w\\s]|$))`,
    `no (?:fue|es|sera|nos es|nos fue) posible (?:incorporarte|avanzar|continuar|seguir|ofrecerte)\\b`,
    `no (?:podemos|podremos|pudimos|poder|vamos a|vamos a poder) ofrecerte ${gap(2)}(?:${JOB_ES}|entrevista)`,
    `no vamos a hacerte ${gap(1)}(?:oferta|propuesta)\\b`,
    "no sos (?:el perfil|la persona|lo que)\\b",
    `(?:tu|su) (?:perfil|candidatura|postulacion|experiencia|solicitud) no (?:se ajusta|coincide|encaja|se alinea|cumple|reune|califica|es compatible|(?:es|fue) (?:el|la|lo) (?:que|elegid|seleccionad)|avanz\\w*|continu\\w*|sigue|seguira|(?:ha )?prosper\\w*)`,
    `(?:quedaste|quedas|has quedado) (?:afuera|fuera)\\b`,
    `(?:(?:fue|ha sido|fuiste|quedaste|quedo) (?:rechazad|desestimad|descartad)[oa]|hemos (?:rechazado|desestimado|descartado) (?:tu|su))\\b`,
    "not (?:to |be |been )?(?:able to )?(?:(?:mov|proceed|progress|continu|advanc)\\w*\\b(?! to\\b)|tak\\w* your (?:\\w+ )?(?:\\w+ )?further\\b)",
    "(?:won't|can't|cannot|couldn't|haven't|unable to) (?:be |been able to )?(?:mov|proceed|progress|continu|advanc)\\w*",
    "(?:not|weren't|wasn't) (?:been |be )?(?:selected|shortlisted|chosen|successful(?! in))\\b",
    "no (?:has pasado|pasaste|has avanzado|avanzaste|has superado|superaste) (?:a |de )?(?:la|el|esta|este)\\b",
    `(?:not|won't|unable|cannot|can't) ${gap(5)}(?:offer you ${gap(3)}(?:${JOB_EN}|interview)|invit(?:e|ing) you)\\b`,
    "not (?:be )?(?:scheduling|arranging) an? interview\\b",
    "decided not to (?:schedule|offer|invite|interview|hire|extend)\\b",
    `(?:not|won't|unable|cannot|can't) ${gap(3)}(?:extend|make) (?:you )?an offer\\b`,
    `(?:not|won't) (?:be )?tak(?:en|ing) ${gap(3)}forward\\b`,
    `(?:application|candidacy|submission) ${gap(6)}unsuccessful\\b`,
    "(?:that you were|you have been|you've been) unsuccessful\\b",
    "no longer (?:being considered|under consideration)\\b",
    "no longer accepting\\b",
    "not among (?:those|the)\\b",
    `(?:not|won't|unable|cannot|can't) ${gap(2)}consider your ${gap(1)}(?:application|candidacy|profile)\\b`,
    `(?:not|isn't|aren't|wasn't|weren't|don't|didn't) ${gap(4)}(?:the|a|an) (?:\\w+ )?(?:match|fit)\\b`,
    "(?:team|we|they|manager|committee|client)(?:'ve|'re| has| have| are| is)? (?:decided to |chosen to |going to )?pass(?:ed)?(?= (?:on (?:your|you|this)\\b|(?:at )?this time\\b)|$|[.,;!])",
    // El puesto ya no está
    `${JOB_ES} ${YES_GAP}(?:cubiert|ocupad|cancelad|cerrad|eliminad)[oa]\\b`,
    `(?:cubrimos|cancelamos|cerramos|completamos|eliminamos|cerrar|cancelar) (?:la|el|esta|este) ${gap(1)}${JOB_ES}(?! con(?:tigo| vos| usted))`,
    `(?:${JOB_ES} ${YES_GAP}se (?:cubrio|cancelo|cerro|elimino)|se (?:cubrio|cancelo|cerro|elimino) (?:la|el|esta|este) ${gap(1)}${JOB_ES})\\b`,
    `${JOB_EN} ${YES_GAP}(?:filled|closed|cancell?ed|eliminated|no longer (?:available|open))\\b`,
    `(?:filled|eliminated|cut|closed|cancell?ed) (?:the|this|our) ${gap(2)}${JOB_EN}\\b`,
    `(?:put|putting|placed|placing) (?:the|this|our) ${gap(3)}on hold\\b`,
    // Entre comas va el nombre del puesto
    "position you applied for, [^,.;!?]{1,60}, (?:has been|was|is) (?:\\w+ )?filled\\b",
    `requisition ${YES_GAP}(?:closed|cancell?ed|filled)\\b`,
    "no longer considering (?:applicants|candidates|applications)\\b",
    `not have an? ${gap(2)}${JOB_EN} for you at this time\\b`,
    `no (?:contamos con|tenemos) (?:una |ninguna )?${JOB_ES} ${gap(1)}que se ajuste a tu perfil\\b`
);

export const OFFER = anyOf(
    `(?:queremos|quisieramos|gustaria|encantaria|alegra|complace|decidimos|podemos|placer|contentos de|felices de|es facil) ${gap(2)}ofrecer(?:te|le) (?:formalmente )?(?:el|la|un|una|este|esta) ${gap(1)}(?:puesto|posicion|vacante|cargo|rol|contrato)\\b`,
    `te ofrecemos (?:formalmente )?(?:el|la) ${gap(1)}(?:puesto|posicion|vacante|cargo|rol)\\b`,
    `(?:adjunt|envi|compart|mand|acerc)\\w* (?:la |tu |una |nuestra )?(?:carta[ -]oferta|oferta formal|oferta economica|oferta con (?:las|tus) condiciones)\\b`,
    `(?:hacerte|hacerle|hacemos llegar|enviarte|enviamos|envio|adjunto|adjuntamos|comparto|compartimos) (?:la|una|nuestra|tu) ${gap(1)}propuesta (?:economica|formal|laboral|salarial|de contratacion)\\b`,
    `(?:queremos|quisieramos|decidimos|gustaria|encantaria) hacer(?:te|le) una ${gap(1)}oferta\\b`,
    `(?:fuiste|quedaste|resultaste|has sido) (?:\\w+ )?seleccionad[oa] para (?:el |la |ocupar |cubrir )${gap(1)}(?:puesto|posicion|vacante|cargo|rol)\\b`,
    "(?:avanzar|seguir|continuar|proceder|comenzar) con (?:tu|su) (?:contratacion|incorporacion|ingreso)\\b",
    `(?:queremos|gustaria|decidimos|encantaria) ${gap(1)}(?:contratarte|(?:incorporarte|sumarte) (?:al|a nuestro) (?:equipo|staff)|que te sumes al (?:equipo|staff))\\b`,
    "bienvenid[oa] al equipo\\b(?! de)",
    "(?:empresa|cliente) te quiere en el equipo\\b",
    `(?:pleased|delighted|thrilled|happy|excited|like|love|glad|want|proud) to (?:formally )?(?:offer you|extend (?:to )?you|make you) (?:the|a|an|this|our) (?:(?!interview|call|chat|chance|opportunity|slot|trial)[\\w'-]+ ){0,3}(?:${JOB_EN}|offer|contract)\\b`,
    `(?:we are|we're|i am|i'm) (?:formally )?offering you the ${gap(2)}${JOB_EN}\\b`,
    "extend (?:you )?an offer to you\\b",
    `attached ${gap(5)}(?:offer letter|employment contract)\\b`,
    "your offer letter (?:is|has been)\\b",
    `(?:like|love|pleased|delighted|thrilled|happy|excited) to extend an offer for the ${gap(4)}${JOB_EN}\\b`,
    "your offer letter from (?:[\\w'&.-]+ ){1,4}(?:is|has been) (?:ready|attached|sent)\\b",
    "they want to hire you\\b",
    "sign (?:the|your|our|this) (?:attached |employment )?(?:offer|contract)\\b(?! for)",
    "you got the job\\b",
    "you(?:'re| are) hired\\b",
    "welcome to the team\\b(?! page)"
);

const WANT = "(?:gustaria|queremos|quisiera|quisieramos|encantaria|queria|queriamos|quiero|quiere|quieren)";
export const INTERVIEW = anyOf(
    `(?:coordin(?!ador|acion)|agend|concret|pact|reprogram)\\w* ${gap(5)}${MEETING_ES}`,
    `(?:programar|programamos|programemos|organizar|organizamos|organicemos) ${gap(5)}${MEETING_ES}`,
    `(?:${WANT}|podemos|podriamos|podes|podrias) ${gap(3)}(?:tener|mantener|hacer|realizar|ofrecerte|proponerte) (?:la|una|un|el|nuestra) ${gap(2)}${MEETING_ES}`,
    `(?:tengamos|avanzar con|pasar a) (?:la|una|un) ${gap(2)}${MEETING_ES}`,
    `(?:invit|convoc|cit)(?:arte|arlo|arla|amos|o|aremos) a ${gap(4)}${MEETING_ES}`,
    `(?:invitacion|convocatoria|citacion) a ${gap(2)}${MEETING_ES}`,
    `entrevista ${gap(7)}(?:confirmad|agendad|programad|reprogramad|coordinad)[oa]\\b`,
    "te esper(?:o|amos) (?:[\\w'-]+ ){0,6}a las \\d",
    `${WANT} ${gap(3)}(?:conversar|conversemos|charlar|charlemos|hablar|hablemos|conocerte|conocerlo|conocerla|reunirnos|juntarnos)\\b`,
    `(?:${WANT}|van a|va a) entrevistar(?:te|lo|la)\\b`,
    `te ${WANT} (?:entrevistar|conocer)\\b`,
    `(?:podemos|podes|podrias|podriamos|bien que|bien si|parece si) ${gap(3)}(?:conversar|charlar|charlemos|charlamos|hablar|hablemos|hablamos|reunirnos|juntarnos)\\b`,
    `(?:un rato|un momento|(?:unos|\\d+) min\\w*|tiempo) ${gap(3)}para (?:conversar|charlar|hablar|que (?:hablemos|charlemos)|una (?:llamada|charla))\\b`,
    `(?:siguiente|proxim[oa]) (?:etapa|paso|instancia|ronda) ?(?:es|sera|:)? ${gap(3)}entrevista\\b`,
    `next (?:up|stage|step|round) ?(?:is|will be|:)? ${gap(3)}${MEETING_EN}`,
    `confirm(?:o|amos) (?:la|tu|su|nuestra) ${gap(1)}entrevista\\b`,
    "que nos (?:juntemos|reunamos|veamos)\\b",
    `(?:pas|mov|cambi|corr)\\w* (?:la|nuestra) entrevista\\b`,
    `(?:move|change|push) (?:our|your|the) ${gap(1)}interview\\b`,
    "do the interview (?:at|on)\\b",
    "confirming (?:our|your|the) interview\\b",
    "like you to meet\\b",
    `disponibilidad (?:horaria|tenes|tendrias|tienes|tiene|entre|esta semana|la semana|para (?:una|coordinar|conversar|hablar|charlar|reunir\\w*|agendar))\\b`,
    "(?:elij|reserv)\\w* un (?:horario|turno)\\b",
    `(?:schedul|arrang|reschedul|coordinat(?!or|ion))\\w* ${gap(5)}${MEETING_EN}`,
    `(?:set(?:ting)? up|book|organi[sz]e|hop on|jump on|get on) ${gap(5)}${MEETING_EN}`,
    `(?:like|love|want|wants|wanted|keen|hoping|excited) (?:for you )?to ${gap(3)}(?:chat|speak|talk|meet|interview you|have an? ${gap(2)}${MEETING_EN})`,
    `invite you (?:to|for) ${gap(4)}(?:${MEETING_EN}|next (?:round|stage|step)\\b)`,
    `invitation to ${gap(2)}interview\\b`,
    "interview invitation\\b",
    `interview ${gap(7)}(?:confirmed|scheduled|booked)\\b`,
    `your ${gap(2)}interview (?:is|will be|has been)\\b`,
    "(?:pick|choose|select|find|book) a (?:time|slot|date)\\b",
    `(?:up|available|free|time|times|slots?|minutes?) for an? ${gap(2)}${MEETING_EN}`,
    `work for (?:an?|the|our) ${gap(2)}${MEETING_EN}`,
    "minutes to (?:chat|talk|speak)\\b",
    "forward to (?:speaking|talking|chatting|meeting) with you (?:on|tomorrow|at|this|next)\\b",
    "set you up with\\b",
    "invitation: ?interview\\b",
    `la entrevista (?:se realizara|sera) (?:manana|el (?:proximo |dia )?(?:${DAY_ES}|\\d))`,
    `la entrevista ${gap(4)}se paso (?:para|a) (?:el|la|las|manana)\\b`,
    "your availability (?:look|for (?:an?|the|next|this)|next|this|on)\\b"
);

const TASK_ES =
    "(?:formulario|prueba|test|desafio|challenge|ejercicio|cuestionario|evaluacion|assessment|video|documentacion|documentos?|datos|referencias|preguntas|cv actualizado|pretension|remuneracion|portfolio|dni|cuil)\\b";
const TASK_EN =
    "(?:forms?|assessment|test|challenge|exercise|questionnaire|assignment|questions|solution|references|documents?|documentation|portfolio|salary|work samples?|updated (?:resume|cv))\\b";

export const ACTION = anyOf(
    // Imperativo, infinitivo o "que completes": "el formulario que completaste" no pide nada
    `(?:complet(?:a|ar|arlo|es|e|en|alo)|envi(?:a|anos|enos|ar|arnos|es|e|en|ame|eme)|mand(?:a|anos|ar|arnos|es|ame)|respond(?:e|enos|er|ernos|as|eme)|contest(?:a|anos|ar|es)|llen(?:a|ar|es)|realiz(?:a|ar|es)|resolver|resolve|resuelvas|hacer|hace|hagas|carg(?:a|ar)|cargues|adjunt(?:a|anos|ar|es)|pas(?:anos|arnos|ame)|compart(?:i|inos|ir|irnos|as)) ${gap(6)}${TASK_ES}`,
    `(?:enviarte|te envio|te enviamos|te mando|te mandamos|te paso|te comparto) ${gap(3)}(?:prueba|desafio|challenge|test|formulario|ejercicio|cuestionario)\\b`,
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
    "accion requerida\\b",
    `please ${gap(8)}upload your (?:resume|cv) and\\b(?!.*talent community)`,
    "attached is (?:the|a|your) (?:take-home|exercise|assignment|test|case study)\\b"
);

export const RECEIVED = oneOf(
    `(?:recibimos|hemos recibido|recibi) (?:correctamente )?(?:tu|su)s? (?:postulacion|cv|candidatura|aplicacion|solicitud|curriculum|datos)`,
    "receipt of your application\\b",
    "recepcion de (?:tu|su) (?:postulacion|cv|candidatura|aplicacion|solicitud|curriculum)",
    `(?:postulacion|candidatura|solicitud) ${gap(5)}(?:fue|ha sido|se) ${gap(1)}(?:recibi|envi|registr)\\w*`,
    "(?:received|got|have) your (?:application|resume|cv|submission)\\b",
    `application ${gap(3)}(?:received|submitted)\\b`
);
export const THANKS_FOR_APPLYING = oneOf(
    `gracias por (?:postularte|postularse|aplicar|(?:tu|su) (?:postulacion|interes|candidatura)|(?:enviar|mandar)\\w* (?:tu|su) (?:cv|curriculum))`,
    "(?:thank you|thanks)(?: \\w+){0,2} for (?:applying|your application|your interest|submitting)"
);
export const WILL_REVIEW = oneOf(
    `(?:revisaremos|evaluaremos|analizaremos|(?:vamos a|va a|estamos|esta|estara) ${gap(1)}(?:revis|evalu|analiz)\\w*) ${gap(2)}(?:tu|su|la|el|lo|las|todas)\\b`,
    "(?:sera|seran) (?:revisad|evaluad|analizad)[oa]s?\\b",
    "(?:la|lo) (?:va|vamos|van) a (?:revisar|evaluar|analizar)\\b",
    `(?:will|'ll|are|is|be) ${gap(3)}(?:review|evaluat|consider|assess)\\w* (?:your|it|the|each|every|all)\\b`
);
/** Lo demás que dice un acuse. Con cualquier otra cosa en el mail, ya no se sabe si es solo eso. */
export const RECEIPT_FILLER = oneOf(
    `(?:nos|se|te|le) ${gap(3)}(?:contact|comunic|pondr|poner en contacto|escribir)\\w*`,
    `(?:will|'ll|may) ${gap(4)}(?:contact\\w*|(?:be|get) in touch|get back|reach out|hear|reply|respond)\\b`,
    "\\d+ (?:dias|semanas|horas|days|weeks|hours)\\b",
    "automatic\\w*|automated|no (?:lo |la )?respond(?:as|er|a|an)\\b|(?:not|n't) (?:reply|respond)|mailbox|casilla",
    `estado de (?:tu|su)|status of your|check (?:its|your|the) (?:application )?status|${gap(1)}portal\\b|follow us|seguinos|faq\\b|preguntas frecuentes|powered by`,
    "(?:gracias|agradec\\w*|thank you|thanks|appreciate) .*(?:paciencia|patience|confianza)",
    "volum\\w*|gran cantidad|individual\\w*",
    "accommodations?\\b|privacidad|privacy"
);
/** Con esto cierra cualquier mail. "¡Éxitos!" cuenta como duda solo si dice en qué. */
export const WELL_WISH = /^\W*(?:(?:muchos |mucha )?(?:exitos|suerte)|good luck|best of luck)\W*$/;
/** Frases hechas que por adentro dicen "no" o "baja" y no hablan de la postulación. */
export const BOILERPLATE = /darse de baja|(?:is )?not monitored|shouldn't take (?:you )?(?:more|longer) than|do not share this email/g;
/** Títulos de un mail automático, que parecen preguntas. */
export const RECEIPT_TITLE = /^\W*(?:(?:y )?como sigue|que sigue|what happens next|what's next|next steps|proximos pasos|do you have questions|(?:tenes|tiene) (?:dudas|preguntas|consultas))\W*$/;

// --- Dudas: con una de estas no se afirma nada ---

/** Algo salió mal, aunque no se entienda qué. Las firmes de rechazo se buscan antes. */
export const SETBACK = oneOf(
    "falta que|depende de|pendiente de|pending|subject to|presupuesto|recort\\w+|cancel\\w+|congel\\w+|en pausa|pausad\\w+|suspend\\w+|withdr\\w+|se cayo|elimin\\w+|descart\\w+|rechaz\\w+|desestim\\w+",
    "de baja|sin efecto|sin contratar|ya no\\b|finaliz\\w+|quedamos sin|no (?:va a poder|pudo) ser|reactiv\\w+|reabr\\w+",
    // Ni siquiera es sobre una postulación
    "webinar|workshop|masterclass|coach\\w*|curso|taller|podcast|newsletter|job alerts?",
    `${SOMEONE_ES}|cubiert[oa]|completamos|exitos\\b|suerte (?:en|con)|una pena|otro rumbo|dificil decision|decision dificil`,
    "budget|headcount|freeze|frozen|on hold|paused?|eliminated|cancell?\\w*|cuts?\\b|(?:an)?other (?:candidates?|applicants?)|someone (?:else|with|who)",
    `(?:not|\\w+n't) ${gap(6)}(?:fit|match)\\b|stronger|no longer|pass(?:ed)? on|wish you|good luck|best of luck|sorry (?:to|that|but)|disappoint\\w*|difficult (?:decision|choice)|tough (?:decision|choice)`
);
/** Solas no alcanzan para un rechazo: también se lamenta un cambio de horario o un archivo que no abre. */
export const REGRET = /\b(?:lamentablemente|lamentamos|lamento|desafortunadamente|por desgracia|sentimos|siento|unfortunately|sadly|regret)\b/;
export const HARMLESS =
    /reprogram|reschedul|postpon|posterg|demor|retras|delay|\bcambio\b|\bmover\b|horario|\bslot\b|\bdia\b|no (?:puede|podemos|pudimos)\b(?! (?:avan|segu|contin|ofrec))|no (?:me|nos) sirve|\b(?:si|if) (?:no|not|\w+ (?:can't|doesn't|don't))\b|no hace falta|no es necesario|no need|not required|complet|abrir|\bopen\b|enferm|gripe|\bsick\b|\d ?(?:am|pm|hs?)\b|archivo|adjunto|attachment|\bfile\b|individual|a tod[oa]s|everyone|every (?:applicant|candidate)/;
/** Un deseo que no se cumplió: "nos hubiera gustado entrevistarte", "we had hoped to make you an offer". */
export const UNFULFILLED = /\b(?:hubiera|hubiese|habria|hubieramos|hubiesemos|habriamos)n? \w+|would(?: have|'ve) \w+|\bhad (?:hoped|wanted|planned)|\bw(?:as|ere) (?:\w+ )?(?:hoping|looking forward)|gustaria poder|encantaria poder|\biba a\b|\bibamos a\b|\bw(?:as|ere) (?:going|about) to|wish (?:we|i) (?:could|had|were)/;
/** Lo decidió el usuario, no la empresa. */
export const YOUR_DECISION = /\b(?:decidiste|(?:has|hayas|habias|haya) decidido|(?:tu|your) decision|you(?:'ve| have)? (?:decided|chosen|declined|withdr\w+))\b/;
/** Hablan de un grupo que lo incluye: "avanzamos con un perfil como el tuyo", "you are one of them". */
export const INCLUDES_YOU = /\bcomo (?:el tuyo|vos)\b|\blike you(?:rs)?\b|you(?:'re| are) one|\bincluyendote|\bentre ell[oa]s\b|\bsos un[oa]\b|\b(?:candidat[oa]|persona), vos\b|with (?:[\w'-]+ ){0,2}(?:candidates?|applicants?|someone|people) (?:with|who have) your (?:background|skills|experience)/;
/**
 * Con un rechazo, algo que dice que el proceso del usuario sigue, lo eligieron para otro puesto o el rechazo fue un
 * error. Vale aunque la oración suene a despedida. "Gracias por participar in the process" no dice nada de eso.
 */
export const ONGOING = oneOf(
    `(?:still|you(?:'re| are)) (?:(?!no\\b|not\\b)\\w+ ){0,3}(?:in the process|on (?:our|the) shortlist)\\b`,
    "(?:sigue|seguis|sigues|continuas) (?:\\w+ )?en (?:proceso|carrera)\\b",
    "(?:will|'ll) (?:now )?resume\\b|pick(?:ing)? \\w+ (?:back )?up\\b|retom(?:a|amos|aremos|ar|o)\\b(?! (?:el )?contacto)",
    `apenas teng(?:a|amos) ${gap(2)}(?:novedades|noticias|news|una respuesta)\\b`,
    "por error|in error|by mistake|disregard|ignor(?:a|e|en) (?:el|our|the|my)\\b",
    "selected you for|(?:you|but) (?:were|are|have been) selected for|te quer(?:emos|ian|iamos) para",
    `${JOB_EN} ${gap(2)}(?:is|stays|remains) (?:still )?open\\b`,
    "(?:^\\W*|[;,] ?|sino que |pero )(?:si )?es el que busc|\\bnot (?:been |be )?selected for (?:\\w+ )?rejection\\b"
);
/** Dicen que cerró, no que haya otra persona ni que se canceló: puede que recién empiecen a mirar los CV. */
export const ONLY_CLOSED = /^(?!.*(?:cubiert|cubri|ocupad|cancel|elimin|filled|complet)).*(?:cerr|clos|accepting)/;
/** Lo que cerró es la recepción de postulaciones. */
export const INTAKE = /\b(?:convocatoria|recepcion|inscripcion(?:es)?|postulaciones|applications|application (?:window|period|process|deadline)|posting|advert\w*)\b/;
/** Si solo dicen que cerró, algo que cuenta que todavía están eligiendo o que falta la respuesta. */
export const UNDECIDED = oneOf(
    "(?:are|is|now|will) (?:now )?(?:\\w+ )?(?:review|evaluat|assess)\\w*",
    "(?:esta|estan|estamos|seguimos|empezamos a|vamos a) (?:\\w+ )?(?:revis|evalu|analiz)\\w*|mira\\w* (?:los|las|todos)\\b",
    "(?:to|for) new (?:applicants|applications|candidates)\\b|(?:a|para) nuevos (?:postulantes|candidatos)\\b|abrimos (?:un[oa]?|otr[oa])\\b",
    "next steps?\\b|you (?:will|'ll) (?:hear|be notified)|in touch|ahora viene|resultados|nos (?:comunic|contact)\\w*|te (?:escrib|avis|cont|llam|cuent)\\w*\\b(?! que)"
);
/** Con un rechazo, una pregunta espera una respuesta: puede ser por otro puesto. Estas no. */
export const SMALL_TALK = /como (?:estas|va|andas|te va)|how are you|contacto|in touch|linkedin/;
/** Con un rechazo, algo que lo deja abierto: otro puesto, u otra postulación que sigue. */
export const STILL_OPEN = oneOf(
    "still (?:active|open|being considered|in (?:the )?(?:running|process|play))",
    "(?:sigue|seguis|sigues|continua) (?:\\w+ )?(?:activ|abiert|en (?:carrera|proceso|pie|juego))",
    "otr[oa]s? (?:\\w+ )?(?:vacante|puesto|posicion|busqueda|rol\\b|area|equipo|proyecto|cliente|oportunidad)",
    `(?:an)?other ${gap(2)}(?:role|position|opening|opportunity|team|job)\\b`,
    "different (?:role|position|team)\\b"
);
/** "Te invitamos a mirar otras búsquedas en la web" cierra igual. */
export const COURTESY_CLOSING = /futur|mas adelante|me quedo con tu|apenas|\bweb\b|website|careers|postul|\bappl|encourage|en cuenta|in mind|on file/;

/** La charla es para explicar el rechazo. */
export const FEEDBACK = /feedback|devolucion|comentarios|encuesta|survey|candidate experience|tu experiencia (?:en|con) el proceso|our decision/;

// --- El contexto ---

/** Lo que cuenta de los candidatos en general: "los perfiles que no avancen…", "only shortlisted candidates…". */
export const ABOUT_CANDIDATES =
    /\b(?:candidat[oa]|finalista|persona) (?:elegid|seleccionad)[oa]\b|\b(?:selected|chosen|successful) candidate\b|\b(?:candidat[oa]s|postulantes|personas|perfiles|quienes) (?:que )?(?:[\w'-]+ ){0,3}(?:(?:pre)?seleccionad|elegid|avancen|avanzan|cumplan|pasen)|\b(?:selected|shortlisted|successful|qualified) (?:candidates|applicants)|\b(?:candidates|applicants|those) (?:who|that|whose)\b/;
const OUR_CHOICE = /\b(?:decid|opta|elegi|eleg|eligi|seleccionamos|avanza(?:r|mos) con|chose|chosen|with (?:other )?(?:candidates|applicants|those))/;
/** Lo que se dice de un grupo, sin haber elegido a nadie, no es sobre el usuario. */
export const isGeneral = (text: string) => ABOUT_CANDIDATES.test(text) && !OUR_CHOICE.test(text);

/** "¿Tenés tiempo para una llamada sobre nuestro servicio?": venden algo. */
export const SALES = /^\W*(?:about|sobre) (?:our|nuestr[oa]s?) (?:\w+ ){0,3}(?:services?|products?|courses?|plans?|servicios?|productos?|cursos?|planes)\b/;
/** "La vacante de una charla informativa": un lugar en una reunión, no un puesto. */
export const SEAT = /^\W*(?:de|en|para) (?:una|la) (?:charla|reunion|entrevista|llamada|prueba)\b/;
/** "Fuiste seleccionada para el puesto de Analista. El jueves es la entrevista grupal": pasó una etapa. */
export const NEXT_STAGE = /\b(?:entrevista|etapa|fase|prueba|evaluacion|dinamica|instancia|interview|stage|round|test|assessment)\b/;

/** Una lista de etapas cuenta cómo es el proceso, no qué pasó. */
export const STAGES = /what to expect|la entrevista sera (?:el|la) (?:paso|etapa|siguiente|segund|tercer|ultim)|^\W*(?:(?:nuestro|el|our|the|this) (?:\w+ )?(?:proceso|process)(?: de seleccion)?|(?:las )?etapas|stages|steps|pasos)(?: (?:\w+ )?(?:consta|consiste|incluye|tiene|es|consists|includes|is|has|son|are)\b| ?:)/;
export const LIST_ITEM = /^\W*(?:\d{1,2} ?[.):-]|[-•*–] )/;

export const CONTRAST = /\b(?:pero|sin embargo|no obstante|aunque|but|however|although|though|solo que)\b/g;
export const CONCESSION = /^\W*(?:aunque|si bien|although|though|while|even though)\b/;
export const CLAUSE_END = /[,;:()—–]|\b(?:y|and|hasta que|until)\b/g;

export const CONDITION = new RegExp(
    `\\b(?:${[
        "si(?! bien\\b)(?= )", "if", "unless", "whether", "en caso", "caso de", "in case", "in the event", "siempre que", "a menos que", "salvo que",
        "de (?:no )?(?:recibir|avanzar|resultar|ser|quedar|haber)", `should (?:your|there|you ${gap(3)}(?:selected|shortlisted|successful|chosen))`,
        "cuando", "when", "una vez que", "once (?:we|you|the|your)", "after (?:that|we)", "luego de que", "despues de que",
    ].join("|")})\\b`,
    "g"
);
/** Un "si" de cortesía no pone en duda lo que sigue: "si te parece bien, coordinemos una llamada". */
export const COURTESY = new RegExp(
    `^(?:si|if) (?:${[
        "(?:no )?(?:te|le) (?:\\w+ )?(?:parece|queda|viene|va|sirve|interesa|conviene|resulta)",
        "(?:no )?(?:podes|puedes|puede)",
        "estas (?:\\w+ )?(?:disponible|libre|interesad|de acuerdo)",
        "(?:tenes|tienes|tiene) (?:\\w+ )?(?:tiempo|un rato|dudas|preguntas|consultas|disponibilidad)",
        "(?:tenes|tienes|tiene|surge) (?:alguna |cualquier )(?:duda|pregunta|consulta)",
        "you(?:'re| are) (?:\\w+ )?(?:available|free|interested|open|up)",
        "you have (?:any |further |some )*(?:questions|time|issues|concerns)",
        `(?:that|this|it|not|\\w+day|the) ${gap(3)}(?:works?|suits?|convenient)`,
        "(?:es|fuera) posible",
        "possible",
    ].join("|")})`
);

/** Parecen negaciones y no lo son. */
export const FALSE_NEGATION = /por que no|why not|why don't(?: we)?|no solo|not only|no dudes en|don't hesitate to|no te olvides de|don't forget to|no es facil|no hubo problema|no hay problema|no te preocupes|sin (?:problema|duda|compromiso|costo)|no problem|no worries|don't worry/g;
export const NEGATION = /\b(?:no|not|nunca|never|sin|without|unable|cannot|tampoco|ni|nor|neither|\w+n't)\b/;
/** Lo mismo, pero después: "no fuiste seleccionada todavía". */
export const NOT_YET_AFTER = /^\W*(?:\w+ ){0,2}(?:todavia|aun|yet)\b/;
export const NOT_YET = /\b(?:todavia|aun|still|yet)\b/;
/** "We haven't moved forward because of the holidays" es una demora, salvo que hable de la postulación o del usuario. */
export const DELAY = /\b(?:couldn't|haven't|hasn't|(?:could|have|has) not)\b/;
export const ABOUT_YOU = /\b(?:you|your|candidacy)\b/;
export const YOUR_APPLICATION = /\byour (?:\w+ )?(?:application|candidacy|profile)\b/;
/** Lo que no avanza está frenado por algo: "no podemos seguir hasta que nos mandes el DNI". */
export const HELD_UP = /\b(?:until|unless|without|hasta|sin(?! embargo\b| duda\b)|falta\w*|missing|incomplet\w*)\b/;
export const NO_PROGRESS = /avan[zc]|contin|segui|sigui|prosegu|prosig|mov|proceed|progress|advanc/;
export const TODAY = /\b(?:hoy|today|tomorrow|manana|esta semana|this week|entrevista|interview|llamada|call)\b/;

/** Ya pasó: "gracias por coordinar la entrevista", "following your interview", "la charla que tuvimos". */
export const ALREADY_HAPPENED =
    /\b(?:gracias por|agradec\w*|thank\w*(?: you)?(?: so much)? for|appreciate|tras|(?:despues|luego) de(?! (?:ver|leer|revisar|analizar|evaluar))|after(?! (?:review|read|look|see|consider|evaluat))|following|since|regarding|ya|already)\b/;
export const PAST_DATE = /\b(?:ayer|pasad[oa]|yesterday|last (?:week|month|\w+day)|que tuvimos|we had)\b/;
export const WISH = /gustaria|queremos|quisiera|encantaria|like to|love to|want to/;
/** La va a coordinar alguien más adelante, o depende de algo que falta. */
export const LATER =
    /\b(?:despues|luego|posteriormente|once|after that|afterwards|later)\b.*(?:remos\b|\bvamos a\b|\bwill\b|'ll\b)|\b(?:contact|comunic)\w*|pon\w* en contacto|\b(?:reach out|(?:be|get) in touch|hear from)\b|in touch|en contacto/;
export const IN_THE_FUTURE = /futur|mas adelante|down the (?:road|line)/;
/** "Happy to chat if you have any questions" no es una invitación. */
export const JUST_IN_CASE = /\b(?:any|have) (?:[\w'-]+ )?questions\b|\bdudas?\b|\bconsultas?\b/;
/** Preguntan por el trabajo, no por un horario: "¿qué disponibilidad tenés para empezar?". */
export const ABOUT_STARTING = /empezar|comenzar|ingresar|incorpora|\bstart|notice period|viajar|relocat|mudar/;
/** Todavía no: depende de que antes pase algo. */
export const FIRST = /\b(?:antes de|before|para poder|in order to)\b/;
export const THANKS = /\b(?:gracias por|agradec\w*|thank\w*(?: you)?(?: so much)? for|appreciate)\b/;
/** Lo hace la empresa, no el usuario: "we will share your portfolio", "vamos a completar la evaluación". */
export const COMPANY_DOES = /(?:\bwe|'ll|\bwill|\bvamos a|\bva a|\bvan a|\bpodremos)\s*$/;
