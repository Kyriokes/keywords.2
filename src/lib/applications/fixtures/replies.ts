// Mails de ejemplo para probar el reconocimiento de respuestas. Son inventados: empresas, personas y direcciones no
// existen. Imitan lo que se pega desde un cliente de correo: encabezados, hilos citados, firmas y pies legales.
import type { ReplyKind } from "../reply";

/** Las postulaciones enviadas contra las que se comparan todos los mails. */
export const SENT = [
    { id: "acme", company: "Acme", jobTitle: "Backend Developer" },
    { id: "globex", company: "Globex S.A.", jobTitle: "Frontend Developer" },
    { id: "initech-engineer", company: "Initech", jobTitle: "Data Engineer" },
    { id: "initech-analyst", company: "Initech", jobTitle: "Data Analyst" },
    { id: "hooli", company: "Hooli Argentina", jobTitle: "Full Stack Developer (React/Node) - Remoto" },
    { id: "umbral", company: "Umbral Salud SRL", jobTitle: "QA Automation Engineer" },
    { id: "vandelay", company: "Vandelay, Inc.", jobTitle: "DevOps Engineer" },
    { id: "nova", company: "Nova", jobTitle: "Product Designer" },
    { id: "sin-empresa", company: null, jobTitle: "Analista Funcional Senior" },
];

export interface SampleReply {
    name: string;
    kind: ReplyKind;
    /** Lo que tiene que proponer, en orden: "id" con confianza HIGH, "id?" con LOW. */
    match: string[];
    text: string;
}

const LEGAL_ES = `Este mensaje y sus adjuntos son confidenciales y están dirigidos únicamente a su destinatario. Si usted no es el
destinatario, lamentablemente no puede usarlo, copiarlo ni reenviarlo. Si lo recibió por error, avise al remitente y elimínelo.`;

const LEGAL_EN = `CONFIDENTIALITY NOTICE: This email and any attachments are confidential and intended solely for the recipient. If you are
not the intended recipient, unfortunately you may not use, copy or disclose it. Please notify the sender and delete it.`;

const MY_MAIL_ES = `El lun, 14 dic 2026 a las 9:30, Sergio Paz (<sergio.paz@correo.example>) escribió:

> Hola, ¿cómo están?
> Quería saber si podemos coordinar una entrevista. Si no fui seleccionado, avísenme igual.
> Gracias por la oferta que publicaron.
>
> Sergio`;

const MY_MAIL_EN = `On Mon, Dec 14, 2026 at 9:30 AM Sergio Paz <sergio.paz@correo.example> wrote:

> Hi team,
> I would love to schedule a call. If you decided not to move forward, please let me know.
> Sergio`;

export const REPLIES: SampleReply[] = [
    // --- Rechazos ---
    {
        name: "rechazo formal con pie legal",
        kind: "REJECTION",
        match: ["acme"],
        text: `De: Selección Acme <no-reply@greenhouse-mail.io>
Para: Sergio Paz
Asunto: Tu postulación a Backend Developer

Hola Sergio:

Gracias por el tiempo que dedicaste a participar en nuestro proceso para Backend Developer. Lamentamos informarte que en
esta oportunidad decidimos avanzar con otros candidatos cuya experiencia se ajusta más a lo que buscamos.

Vamos a guardar tu CV para futuras búsquedas. ¡Muchos éxitos!

Equipo de Talento
Acme

${LEGAL_ES}`,
    },
    {
        name: "rechazo corto de una persona, con el hilo abajo",
        kind: "REJECTION",
        match: ["globex"],
        text: `Hola Sergio, ¿cómo estás?

Te cuento que finalmente no vamos a seguir adelante con tu perfil para esta búsqueda. Fue una decisión difícil.
Cualquier cosa me escribís.

Saludos,
Paula Ferrán
Recursos Humanos | Globex

${MY_MAIL_ES}`,
    },
    {
        name: "búsqueda cubierta",
        kind: "REJECTION",
        match: ["umbral"],
        text: `Estimado Sergio,

Le escribimos desde Umbral Salud para comentarle que la vacante de QA Automation Engineer ya fue cubierta.
Le agradecemos su interés y le deseamos éxitos en su búsqueda laboral.

Atentamente,
Capital Humano`,
    },
    {
        name: "no quedó seleccionado, después de la entrevista",
        kind: "REJECTION",
        match: ["hooli"],
        text: `Hola Sergio!

Gracias por la entrevista del martes, fue un gusto conocerte. Después de hablarlo con el equipo, esta vez no quedaste
seleccionado para el puesto. Si querés, coordinamos una llamada para darte una devolución.

Abrazo,
Mili
Hooli Argentina`,
    },
    {
        name: "el perfil no se ajusta",
        kind: "REJECTION",
        match: ["nova"],
        text: `Asunto: Novedades de tu postulación en Nova

Hola, Sergio.

Revisamos tu portfolio para Product Designer y tu perfil no se ajusta a lo que el equipo necesita en este momento.
Si en el futuro surge una búsqueda que coincida con tu experiencia, te contactaremos para coordinar una entrevista.

El equipo de Nova
No respondas a este correo.`,
    },
    {
        name: "rejection de plantilla con equal opportunity",
        kind: "REJECTION",
        match: ["vandelay"],
        text: `From: Vandelay Recruiting <no-reply@ashbyhq.com>
Subject: Your application to Vandelay

Hi Sergio,

Thank you for applying to the DevOps Engineer role at Vandelay. After careful consideration, we have decided not to move
forward with your application at this time.

We wish you the best in your search.

Vandelay Recruiting Team

Vandelay is an equal opportunity employer. We are happy to offer reasonable accommodations during the interview process.`,
    },
    {
        name: "unable to offer you the position",
        kind: "REJECTION",
        match: ["initech-engineer", "initech-analyst?"],
        text: `Dear Sergio,

Thank you for interviewing for the Data Engineer position with Initech. We enjoyed our conversation, but we are unable to offer
you the position. The hiring manager selected another candidate with more streaming experience.

Kind regards,
Dana Whitlock
People Team, Initech

${LEGAL_EN}`,
    },
    {
        name: "unfortunately, sin nombrar cuál de los dos puestos",
        kind: "REJECTION",
        match: ["initech-engineer?", "initech-analyst?"],
        text: `Hi Sergio,

Unfortunately, we won't be moving forward with your candidacy at Initech. We received a very high number of applications
and had to make some tough choices.

Best,
Initech Talent`,
    },
    {
        name: "position has been filled",
        kind: "REJECTION",
        match: ["acme"],
        text: `Hello Sergio,

I wanted to let you know that the Backend Developer position at Acme has been filled. We'll keep your resume on file and
will reach out to schedule an interview if your profile matches a future opening.

Tom Barrow
Talent Partner

${MY_MAIL_EN}`,
    },
    {
        name: "solo dice unfortunately: no alcanza",
        kind: "UNKNOWN",
        match: ["globex"],
        text: `Subject: Globex - Frontend Developer

Hi Sergio,

Thanks so much for your interest in Globex and for the time you spent with us. Unfortunately, this one didn't work out.

All the best,
Irina`,
    },
    {
        name: "oferta que se llevó otra persona",
        kind: "REJECTION",
        match: ["umbral"],
        text: `Hola Sergio,

La posición la terminamos ofreciendo a una persona con más años en salud, así que por ahora no continuamos con tu
candidatura. Te agradezco mucho la buena onda en las charlas.

Lucía Marmol
Umbral Salud`,
    },
    {
        name: "rechazo con encuesta y link de turnos en la firma",
        kind: "REJECTION",
        match: ["hooli"],
        text: `Hi Sergio,

We've decided to proceed with other candidates for the Full Stack Developer role. Please complete this two-minute form to
tell us about your candidate experience.

Nadia Brook
Recruiter at Hooli
https://hooli.example/careers`,
    },

    // --- Entrevistas ---
    {
        name: "invitación a coordinar entrevista",
        kind: "INTERVIEW",
        match: ["acme"],
        text: `Asunto: Proceso de selección - Backend Developer en Acme

Hola Sergio, ¿cómo va?

Soy Julián, de Acme. Vimos tu CV y nos gustaría coordinar una entrevista para conocerte mejor. ¿Qué disponibilidad tenés
entre martes y jueves?

Saludos,
Julián Otero
Talent Acquisition

${LEGAL_ES}`,
    },
    {
        name: "respuesta arriba de mi mail",
        kind: "INTERVIEW",
        match: ["globex"],
        text: `Hola Sergio! Sí, dale. ¿Te queda bien que charlemos el miércoles a las 15? Te mando el link de Meet.

Paula
Globex

${MY_MAIL_ES}`,
    },
    {
        name: "entrevista confirmada con link",
        kind: "INTERVIEW",
        match: ["umbral"],
        text: `Estimado Sergio:

Su entrevista con Umbral Salud quedó confirmada para el lunes 21 de diciembre a las 11:00 (hora de Buenos Aires).
Unirse a la reunión: https://meet.google.com/abc-defg-hij

Saludos cordiales,
Capital Humano`,
    },
    {
        name: "reprogramación que empieza con lamentablemente",
        kind: "INTERVIEW",
        match: ["hooli"],
        text: `Hola Sergio,

Lamentablemente tenemos que reprogramar la entrevista de mañana porque Mili está con gripe. ¿Podés el viernes a la misma
hora?

Gracias por la comprensión,
Equipo Hooli`,
    },
    {
        name: "si te interesa, una charla",
        kind: "INTERVIEW",
        match: ["sin-empresa?"],
        text: `Hola Sergio, soy consultora de selección y estoy llevando la búsqueda de Analista Funcional Senior para un cliente.

Si te interesa, me gustaría conversar con vos 20 minutos esta semana para contarte más.

Rocío Baldi`,
    },
    {
        name: "schedule a call",
        kind: "INTERVIEW",
        match: ["vandelay"],
        text: `Hi Sergio,

Thank you for applying to Vandelay! Your background looks great and we'd like to schedule a call to talk about the DevOps
Engineer role. Please pick a time that works for you: https://calendly.com/vandelay-talent/30min

Best,
Art
Vandelay

${LEGAL_EN}`,
    },
    {
        name: "invite to interview, after reviewing",
        kind: "INTERVIEW",
        match: ["initech-analyst", "initech-engineer?"],
        text: `Subject: Next steps - Data Analyst at Initech

Hello Sergio,

After reviewing your application, we would like to invite you to an interview with our analytics lead. It will take about
45 minutes over Zoom. Are you available on Thursday or Friday?

Dana Whitlock
Initech`,
    },
    {
        name: "chat informal in English, with quoted thread",
        kind: "INTERVIEW",
        match: ["nova"],
        text: `Hey Sergio, great portfolio! Would you be up for a quick chat with our design lead next week?

Cheers,
Kim, Design Ops @ Nova

${MY_MAIL_EN}`,
    },
    {
        name: "second round",
        kind: "INTERVIEW",
        match: ["acme"],
        text: `Hi Sergio,

Congratulations! You did great in the first round and the team would love to meet you for a final interview at Acme.
What does your availability look like next week?

If you are selected after that, we'll make you an offer before the holidays.

Tom`,
    },
    {
        name: "invitación a la entrevista técnica, con hilo de Outlook",
        kind: "INTERVIEW",
        match: ["globex"],
        text: `Sergio, buenas tardes.

Te convocamos a una entrevista técnica con el líder del equipo, el jueves a las 16 h en nuestras oficinas de Globex.

Paula Ferrán

De: Sergio Paz <sergio.paz@correo.example>
Enviado: lunes, 14 de diciembre de 2026 9:30
Para: Paula Ferrán
Asunto: RE: Frontend Developer

Hola Paula, lamentablemente no puedo avanzar esta semana porque estoy de viaje.`,
    },

    // --- Ofertas ---
    {
        name: "oferta en castellano",
        kind: "OFFER",
        match: ["acme"],
        text: `Hola Sergio:

¡Felicitaciones! Después de las entrevistas queremos ofrecerte el puesto de Backend Developer en Acme. Te adjunto la
carta oferta con el sueldo y la fecha de ingreso. Si decidís no avanzar, avisanos antes del viernes.

Julián Otero

${LEGAL_ES}`,
    },
    {
        name: "propuesta económica",
        kind: "OFFER",
        match: ["umbral"],
        text: `Sergio, buen día.

Tal como hablamos, te hacemos llegar la propuesta económica para sumarte a Umbral Salud como QA Automation Engineer.
Quedo a la espera de tu respuesta.

Lucía Marmol`,
    },
    {
        name: "pleased to offer",
        kind: "OFFER",
        match: ["vandelay"],
        text: `Dear Sergio,

We are pleased to offer you the position of DevOps Engineer at Vandelay. Your offer letter is attached. If you decide not to
move forward, please let us know by Friday.

Sincerely,
Art

${LEGAL_EN}`,
    },
    {
        name: "extend an offer, with a call to go over it",
        kind: "OFFER",
        match: ["initech-engineer", "initech-analyst?"],
        text: `Hi Sergio!

Great news: the team at Initech would like to extend you an offer for the Data Engineer role. Can we schedule a call tomorrow
to go over the details?

Dana`,
    },

    // --- Te piden algo ---
    {
        name: "prueba técnica",
        kind: "ACTION",
        match: ["globex"],
        text: `Hola Sergio,

Gracias por postularte a Globex. Para continuar con el proceso te pedimos que completes la prueba técnica que está en este
link. Tenés cinco días. Una vez que la revisemos, coordinaremos una entrevista con el equipo.

Paula`,
    },
    {
        name: "pretensión salarial",
        kind: "ACTION",
        match: ["hooli"],
        text: `Hola Sergio! Recibimos tu postulación para Full Stack Developer en Hooli.

¿Nos podrías indicar tu pretensión salarial en bruto y tu nivel de inglés?

Gracias!
Mili`,
    },
    {
        name: "faltan datos, empieza con lamentablemente",
        kind: "ACTION",
        match: ["umbral"],
        text: `Estimado Sergio,

Lamentablemente no pudimos abrir el archivo de su CV. Por favor, envíenos el documento nuevamente en PDF para poder seguir.

Capital Humano
Umbral Salud`,
    },
    {
        name: "take-home assignment",
        kind: "ACTION",
        match: ["acme"],
        text: `Hi Sergio,

Thanks for applying to Acme. The next step is a short take-home assignment. Please submit your solution by Monday, December 28.
We can't move forward until we receive it.

Tom Barrow`,
    },
    {
        name: "formulario de datos",
        kind: "ACTION",
        match: ["vandelay"],
        text: `Subject: Action required: your application to Vandelay

Hi Sergio,

Please fill out the work authorization form below so that we can continue processing your application. If you are selected for an
interview, a recruiter will contact you.

Vandelay People Operations`,
    },

    // --- Acuses automáticos ---
    {
        name: "acuse en castellano",
        kind: "RECEIPT",
        match: ["acme"],
        text: `Asunto: Recibimos tu postulación

¡Hola, Sergio!

Recibimos tu postulación para Backend Developer en Acme. Nuestro equipo va a revisar tu perfil y, si avanzás en el proceso,
nos vamos a poner en contacto para coordinar una entrevista.

Si no recibís novedades en 30 días, lamentablemente tu perfil no fue seleccionado.

Este es un mensaje automático, por favor no lo respondas.`,
    },
    {
        name: "acuse que nombra la entrevista solo si te eligen",
        kind: "RECEIPT",
        match: ["vandelay"],
        text: `Thank you for applying to Vandelay!

We have received your application for DevOps Engineer. If selected for an interview, you will hear from our team within two
weeks. Unfortunately, due to the volume of applications, we are not able to reply to everyone individually.

Please do not reply to this email.`,
    },
    {
        name: "acuse con el proceso explicado",
        kind: "RECEIPT",
        match: ["hooli"],
        text: `Hola Sergio,

Gracias por tu interés en Hooli. Tu postulación fue registrada correctamente.

¿Cómo sigue? Los candidatos preseleccionados tendrán una entrevista con Recursos Humanos, una prueba técnica y una charla con el
equipo. En caso de que tu perfil avance, te vamos a escribir.

Saludos,
Hooli Argentina

Para dejar de recibir estos correos, podés darte de baja acá.`,
    },
    {
        name: "acuse de una marca de ATS",
        kind: "RECEIPT",
        match: [],
        text: `Thank you for applying to Greenhouse!

Your application has been received. In case you are a match for the role, someone will reach out to set up a call.

Powered by Greenhouse`,
    },
    {
        name: "acuse in case you are shortlisted",
        kind: "RECEIPT",
        match: ["initech-engineer?", "initech-analyst?"],
        text: `Dear Applicant,

This is to confirm that we received your resume. In case you are shortlisted, our team at Initech will get in touch to arrange an
interview. We appreciate your patience.

Initech Careers`,
    },
    {
        name: "acuse con muchas gracias y nada más",
        kind: "RECEIPT",
        match: ["umbral"],
        text: `Muchas gracias por postularte a la oferta de QA Automation Engineer en Umbral Salud. Evaluaremos tu candidatura a la
brevedad.

${LEGAL_ES}`,
    },

    // --- No se sabe: decide el usuario ---
    {
        name: "no para este puesto, sí para otro",
        kind: "UNKNOWN",
        match: ["globex"],
        text: `Hola Sergio,

Aunque no avanzaremos con este puesto, nos gustaría coordinar una charla por otro que se abre en enero en Globex.

Paula`,
    },
    {
        name: "not this role, but another one",
        kind: "UNKNOWN",
        match: ["acme"],
        text: `Hi Sergio,

We've decided to move forward with other candidates for the Backend Developer role at Acme. However, we'd love to schedule a call
about another position on the platform team.

Tom`,
    },
    {
        name: "todavía lo están viendo",
        kind: "UNKNOWN",
        match: ["hooli"],
        text: `Hola Sergio, ¿cómo estás? Todavía no tenemos una definición. Esto no es un rechazo: el equipo está de vacaciones y retoma la
semana que viene. Te aviso apenas sepa algo.

Mili, de Hooli`,
    },
    {
        name: "demora en inglés",
        kind: "UNKNOWN",
        match: ["vandelay"],
        text: `Hi Sergio,

Just a quick update: we're still reviewing candidates for the DevOps Engineer role and need a few more days. Thanks for bearing with
us!

Art, Vandelay`,
    },
    {
        name: "búsqueda en pausa",
        kind: "UNKNOWN",
        match: ["umbral"],
        text: `Estimado Sergio:

La búsqueda de QA Automation Engineer quedó en pausa hasta febrero por un tema de presupuesto. Lo mantendremos al tanto.

Umbral Salud`,
    },
    {
        name: "un mail que no tiene que ver",
        kind: "UNKNOWN",
        match: [],
        text: `Hola Sergio, te paso las fotos del asado del domingo. ¡Qué bien salió todo! Avisame cuándo repetimos.

Un abrazo,
Nico`,
    },
];

/**
 * Mails cortos, cada uno con una forma distinta de decirlo o con una trampa. Se prueban solo contra el tipo.
 */
export const SHORT_REPLIES: [kind: ReplyKind, text: string][] = [
    ["REJECTION", "Hola Sergio, gracias por participar. En esta ocasión hemos decidido continuar el proceso con otros postulantes. Te deseamos lo mejor."],
    ["REJECTION", "Sergio, después de analizar tu candidatura, hemos optado por otro perfil más alineado con el rol."],
    ["REJECTION", "Queríamos contarte que ya cubrimos la posición. Gracias por tu tiempo."],
    ["REJECTION", "Te agradecemos tu interés, pero en esta oportunidad no fuiste elegido para continuar."],
    ["REJECTION", "Your application was not successful on this occasion."],
    ["REJECTION", "We've decided to go in a different direction for this role. Thanks again for your time."],
    ["REJECTION", "After much thought, we will not be progressing your application any further."],
    ["REJECTION", "We regret to inform you that we have chosen another candidate."],
    ["REJECTION", "Although we were impressed with your skills, we have decided to pursue other candidates whose experience more closely matches our needs."],
    ["REJECTION", "Thank you for your interest in the role. At this time we are not moving forward with your application, but we encourage you to apply again."],
    ["REJECTION", "No vamos a poder avanzar con tu postulación. Si te interesa otra búsqueda, mirá nuestra web."],
    ["REJECTION", "Por el momento tu perfil no coincide con lo que buscamos; si surge algo más acorde te contactamos."],
    ["REJECTION", "Hola! Te aviso que la búsqueda se cerró. Gracias por todo"],
    ["UNKNOWN", "Desafortunadamente, esta vez no pudo ser. Te mandamos un abrazo."],
    ["REJECTION", "Lamentamos comunicarte que tu postulación no ha prosperado. Te invitamos a completar el formulario de feedback."],
    ["REJECTION", "You have not been selected to move to the next stage."],
    ["REJECTION", "We won't be able to offer you an interview this time."],
    ["INTERVIEW", "Hola Sergio, ¿podrías pasarme tu disponibilidad para una llamada de 30 minutos?"],
    ["INTERVIEW", "¿Tenés un rato mañana para hablar? Quería contarte del rol."],
    ["INTERVIEW", "Hi! Are you free for a 20 minute call on Tuesday?"],
    ["INTERVIEW", "We were impressed by your application and would like to move you to the next stage: a video interview with the hiring manager."],
    ["INTERVIEW", "Your interview with Acme has been scheduled for Monday at 3pm."],
    ["INTERVIEW", "Te comparto el link de calendly para que elijas un horario: https://calendly.com/ana/30"],
    ["INTERVIEW", "Nos encantaría conocerte. ¿Te viene bien el jueves a las 10?"],
    ["INTERVIEW", "Please let me know what times work for you next week so we can set up an interview."],
    ["INTERVIEW", "Tu perfil nos interesó mucho, así que quisiéramos invitarte a una entrevista por Teams."],
    ["INTERVIEW", "Asunto: Entrevista Acme\n\nHola Sergio, te espero mañana a las 10 en Av. Siempreviva 742."],
    ["INTERVIEW", "I'd like to introduce you to our CTO. Could you share a few slots for a chat this week?"],
    ["INTERVIEW", "Gracias por tu postulación. Me gustaría que tengamos una charla con vos el lunes."],
    ["OFFER", "¡Bienvenido al equipo! Te mando los detalles del contrato."],
    ["OFFER", "We're thrilled to offer you the role of Senior Engineer. Details attached."],
    ["OFFER", "Please find attached your employment contract and offer letter."],
    ["OFFER", "Nos encantaría que te sumes a Acme. Te adjuntamos la oferta con las condiciones."],
    ["OFFER", "Quedaste seleccionado para el puesto. ¡Felicitaciones!"],
    ["ACTION", "Como siguiente paso, te enviamos un challenge técnico. Tenés 72 horas."],
    ["ACTION", "Please complete the online assessment within 5 days."],
    ["ACTION", "Para seguir con el proceso necesitamos que nos mandes tus referencias laborales."],
    ["ACTION", "¿Cuál es tu expectativa salarial?"],
    ["ACTION", "Could you share your salary expectations and notice period?"],
    ["ACTION", "Hi Sergio, thanks for applying. Before we proceed, please answer the questions in the form below."],
    ["RECEIPT", "Gracias por tu interés en trabajar con nosotros. Vamos a revisar tu CV y, de avanzar, te contactaremos."],
    ["RECEIPT", "Your application has been submitted. We'll review it and get back to you if there's a fit."],
    ["RECEIPT", "Hi Sergio, we got your application! Our team will review it. If your qualifications match our needs, we will contact you to schedule an interview."],
    ["RECEIPT", "Confirmamos la recepción de tu CV. Muchas gracias por postularte."],
    ["RECEIPT", "Tu solicitud se envió correctamente. Podés ver el estado en el portal."],
    ["RECEIPT", "Thank you for your application. Due to the high volume, only shortlisted candidates will be contacted for an interview."],
    ["RECEIPT", "Thanks for applying! What happens next? Our recruiters will review your resume. If it's a match, we'll schedule a call."],
    ["UNKNOWN", "Hola Sergio, seguimos evaluando candidatos, te confirmo la semana próxima."],
    ["UNKNOWN", "Hola Sergio, estuve de vacaciones. ¿Seguís buscando trabajo?"],
    ["UNKNOWN", "Thanks for your email. I'll get back to you soon."],
    ["UNKNOWN", "La persona que lleva tu proceso ya no trabaja acá. A partir de ahora te escribo yo."],
    ["UNKNOWN", "Out of office: I will be back on January 4."],
    ["UNKNOWN", "No pudimos coordinar la entrevista hoy, te escribo mañana."],
    ["REJECTION", "Hola Sergio, como te adelanté por teléfono, el cliente eligió a otra persona. Igual me quedo con tu contacto."],
    ["REJECTION", "Buenas tardes. Informamos que el proceso de selección ha finalizado y usted no ha resultado seleccionado. Saludos."],
    ["REJECTION", "Hola, gracias por la prueba que mandaste. El equipo la revisó y decidimos no continuar. Te paso algunos comentarios abajo."],
    ["REJECTION", "Sergio: tu candidatura ha sido descartada para esta vacante. Puedes seguir viendo ofertas en nuestra web."],
    ["REJECTION", "Hi Sergio, I'm sorry to say that we've filled the role internally. I'd be glad to stay in touch."],
    ["REJECTION", "Thanks for coming in last week. The team felt that other candidates were a closer fit, so we're going to pass this time."],
    ["REJECTION", "I have some disappointing news: we've chosen not to proceed with your application."],
    ["REJECTION", "We appreciate the time you took to interview with us. We've made the difficult decision to not extend an offer."],
    ["REJECTION", "Your profile isn't a match for what we need right now. Keep an eye on our careers page."],
    ["REJECTION", "Hola Sergio, por restructuración la posición fue cancelada. Perdón por las vueltas."],
    ["REJECTION", "Hola Sergio. Quería avisarte que no vamos a avanzar. ¡Gracias por todo y éxitos!"],
    ["REJECTION", "Lamentablemente en esta ocasión no has pasado a la siguiente fase del proceso."],
    ["INTERVIEW", "Sergio, buen día! Avanzaste en el proceso. El próximo paso es una entrevista con el gerente de sistemas. ¿Podés el lunes 28 a las 14?"],
    ["INTERVIEW", "Hola, ¿cómo estás? Vi tu perfil y me interesó. ¿Podemos tener una llamada corta hoy a la tarde?"],
    ["INTERVIEW", "Le confirmamos la entrevista del día 28/12 a las 9 h. Presentarse con DNI."],
    ["INTERVIEW", "Hi Sergio, looking forward to speaking with you tomorrow at 2pm. Here's the Zoom link: https://us02web.zoom.us/j/123456"],
    ["INTERVIEW", "Something came up on our end. Could we move our interview to Thursday at 10?"],
    ["INTERVIEW", "Great chatting today! I'd like to set you up with Maria, our engineering manager, for a 45 min technical interview."],
    ["INTERVIEW", "Te propongo que nos juntemos por Meet el martes o miércoles, lo que te quede más cómodo."],
    ["INTERVIEW", "Thanks for submitting the take-home. We loved it! Next up is a call with the team. When are you free?"],
    ["OFFER", "Hola Sergio, el equipo quedó encantado con vos y queremos hacerte una oferta. ¿Te puedo llamar hoy?"],
    ["OFFER", "I'm delighted to let you know that we'd like to offer you the job! Starting salary would be as discussed."],
    ["OFFER", "Congratulations Sergio, you got the job! HR will send the paperwork this week."],
    ["OFFER", "Nos complace informarte que has sido seleccionado para ocupar el cargo de Analista. Adjuntamos el contrato."],
    ["OFFER", "Please review and sign the attached offer by Friday."],
    ["ACTION", "Hola Sergio, para la entrevista con el cliente necesito que me mandes tu CV en inglés."],
    ["ACTION", "¿Me decís cuánto estás buscando ganar en mano y cuándo podrías empezar?"],
    ["ACTION", "Tenés una tarea pendiente: completá el video de presentación antes del 30/12."],
    ["ACTION", "Next step: a coding exercise on HackerRank. You'll have 90 minutes. Click here to begin."],
    ["ACTION", "Could you send me two professional references?"],
    ["ACTION", "Do you require visa sponsorship to work in the EU? Please reply so we can continue."],
    ["RECEIPT", "¡Gracias por postularte! Recibimos tus datos. Nuestro equipo de selección se comunicará con vos si tu perfil es adecuado para el puesto."],
    ["RECEIPT", "Hola, tu postulación a Analista Funcional ya fue enviada a la empresa. ¡Suerte!"],
    ["RECEIPT", "We've received your application and will be in touch soon. In the meantime, follow us on LinkedIn. Do you have questions? Visit our FAQ."],
    ["RECEIPT", "This is an automated message to confirm we have your application. You may be contacted for an interview."],
    ["UNKNOWN", "Sergio, gracias por la charla de hoy. Lo hablo con el equipo y te cuento."],
    ["UNKNOWN", "Hi Sergio, thanks for the update. Enjoy your holidays!"],
    ["UNKNOWN", "El proceso viene un poco demorado por las fiestas, pero seguís en carrera."],
    ["UNKNOWN", "Hola Sergio, por ahora no hay novedades. Apenas tenga algo te aviso."],
    ["UNKNOWN", "No te preocupes, no vamos a avanzar sin tu confirmación."],
    ["UNKNOWN", "We have not taken any decision yet."],
    ["UNKNOWN", "Tu postulación no fue revisada todavía, dame unos días."],
    ["ACTION", "Tu postulación no está completa: por favor, adjuntá tus documentos."],
    ["UNKNOWN", "No hubo cambios y seguimos con tu postulación."],
    ["UNKNOWN", "Todavía no hemos seleccionado a nadie."],
    ["UNKNOWN", "La posición todavía no fue cubierta, seguimos viendo gente."],
    ["UNKNOWN", "The position has not been filled yet."],
    ["UNKNOWN", "La búsqueda no está cerrada, tranquilo."],
    ["UNKNOWN", "Hola, quedo fuera de la oficina hasta el 4 de enero."],
    ["INTERVIEW", "Buenas noticias: seguís con otra persona del equipo. ¿Podemos hablar el lunes?"],
    ["UNKNOWN", "Hi Sergio, our attempts to reach you were unsuccessful. What is your phone number?"],
    ["UNKNOWN", "We were not successful in reaching you by phone."],
    ["RECEIPT", "Recibimos tu postulación para Coordinador de Call Center."],
    ["ACTION", "Please complete the coding test. Happy to chat if you have any questions."],
    ["UNKNOWN", "Hemos descartado otras opciones y seguimos viendo tu caso."],
    ["UNKNOWN", "Other candidates are still being interviewed, so we'll decide next week."],
    ["UNKNOWN", "We're going with another agency for our payroll, so your contact there changes."],
    ["ACTION", "No podemos avanzar con tu postulación hasta que nos envíes tu documentación."],
    ["ACTION", "Your application is not complete. Please upload your documents to continue."],
    ["RECEIPT", "Thanks for applying. Please note we can only reply to selected candidates. If you have not heard from us in 3 weeks, your application was unsuccessful."],
    ["INTERVIEW", "No hubo problema con el cambio, coordinamos la entrevista para el martes."],
    ["UNKNOWN", "Aún no tenemos fecha para la entrevista."],
    ["UNKNOWN", "Gracias por postularte a la oferta de empleo de Diseñador. Las ofertas de trabajo se publican los lunes."],
    ["OFFER", "No es fácil decirlo por mail, pero ¡queremos ofrecerte el puesto!"],
    ["UNKNOWN", "You are not required to continue with the old form."],
];

/**
 * Mails que se confundían con otra cosa. No saber está bien; equivocarse de tipo, no: cada grupo dice a cuáles puede
 * llegar, además de UNKNOWN.
 */
export const TRICKY_REPLIES: { allowed: ReplyKind[]; texts: string[] }[] = [
    {
        allowed: ["REJECTION"],
        texts: [
            "nos hubiera gustado coordinar una entrevista con vos pero ya completamos la vacante",
            "I was really looking forward to scheduling an interview with you, however leadership eliminated the position",
            "no fue posible incorporarte. Te invitamos a coordinar una charla de feedback",
            "we'd love to offer you the job, but the budget was cut and we can't make any hires",
            "Gracias por tu postulación. Hemos optado por candidatos cuyo perfil se adapta mejor",
            "Gracias por postularte. hemos decidido apostar por otros perfiles",
            "Gracias por postularte. hemos optado por candidatos con mayor experiencia",
            "Gracias por postularte. tu perfil no fue el elegido",
            "Gracias por postularte. Decidimos cerrar la búsqueda sin contratar a nadie",
            "Thank you for applying. we decided to go with a candidate who more closely matches",
            "Thank you for applying. we put this role on hold and are closing all applications",
            "Thank you for applying. we don't feel this is the right fit",
            "Thank you for applying. We will not be inviting you to interview",
            "Thank you for applying. after review the team has passed",
            "As an equal opportunity employer we review everyone carefully. Unfortunately, we will not be moving forward",
            "Promovemos la igualdad de oportunidades. Lamentamos informarte que no fuiste seleccionado",
            "Nos hubiera gustado hacerte una oferta formal, pero el presupuesto se recortó",
            "We had hoped to extend you an offer, but the role was eliminated",
            "Nos gustaría poder ofrecerte el puesto, pero elegimos a alguien con más experiencia",
            "Nos habría encantado coordinar una entrevista, pero ya elegimos a alguien",
            "We would have loved to schedule an interview with you, but we already hired someone",
            "Unfortunately we chose someone else. We'd be happy to schedule a feedback call",
            "Quedó otra persona. Si querés agendamos una llamada para darte feedback",
        ],
    },
    {
        allowed: ["INTERVIEW"],
        texts: [
            "lamentablemente Pablo no puede el miércoles. ¿Te sirve pasar la entrevista al viernes?",
            "unfortunately Dave is out sick today so we need to find a new slot for our conversation",
            "lamentablemente ese horario no me sirve. ¿Podés el jueves a las 10 para la entrevista?",
            "Unfortunately 3pm doesn't work for us. Can we do the interview at 4pm instead?",
            "Lamentablemente se me complicó hoy. ¿Lo pasamos a mañana a las 11?",
        ],
    },
    {
        allowed: ["RECEIPT"],
        texts: [
            "Recibimos tu postulación. De no recibir noticias nuestras en 30 días, significa que tu perfil no fue seleccionado",
            "Recibimos tu CV. Los perfiles que no avancen en el proceso van a recibir un mail",
            "Thank you for applying to Acme. We received your application. Here's what to expect: 1. Screening 2. Interview 3. Final 4. Offer letter",
            "Recibimos tu postulación. Nuestro proceso: entrevista, prueba, y te enviamos una oferta formal",
        ],
    },
    {
        allowed: [],
        texts: [
            "no quedaste para la posición de Backend, pero nos gustaría entrevistarte para otra vacante",
            "You are no longer being considered for London but your application for Buenos Aires is still active. Would you like to talk about it?",
        ],
    },
    // Rechazos que nombran una entrevista, una oferta o el puesto
    {
        allowed: ["REJECTION"],
        texts: [
            "Sergio, te iba a escribir para coordinar una entrevista y justo me avisaron que el puesto se lo dieron a un interno.",
            "La vacante fue dada de baja por la gerencia. Cuando se reactive, te llamo para coordinar una entrevista.",
            "Recibimos tu postulación y la analizamos. No responde a los requisitos de la búsqueda.",
            "Queremos entrevistarte más adelante; hoy no tenemos vacantes.",
            "Lamentamos no poder ofrecerte una entrevista en esta oportunidad.",
            "It was a pleasure to interview you. Unfortunately the panel felt another applicant was a stronger match.",
            "We've had to freeze hiring, so we can't extend an offer right now.",
            "We will not be progressing to the interview stage with your application.",
            "Although your interview went well, we're not in a position to offer you the job.",
            "Queríamos agradecerte por la entrevista del lunes. El equipo eligió avanzar con otra persona.",
            "The interview we had scheduled for Friday is cancelled as the role has been filled.",
            "Decidimos pausar la contratación de este rol hasta nuevo aviso, así que no vamos a poder ofrecerte el puesto.",
            "No sos lo que estamos buscando para este puesto. Gracias.",
            "Sergio, cómo va? Te cuento: el equipo quería avanzar con vos, incluso habían pensado en hacerte una propuesta económica, pero de arriba bajaron la orden de no contratar hasta marzo.",
            "Hi Sergio, we have now concluded our interviews and have offered the role to another candidate. We will keep your details on file.",
            "Thanks for taking the assessment. Your score did not meet the threshold for an interview.",
            "Buen día. Le agradecemos su participación en el proceso. Por esta vez no continuaremos con su candidatura, aunque nos gustaría conservar sus datos para próximas entrevistas.",
            "We'd love to interview you but you don't meet the visa requirements.",
            "Nos encantaría hacerte una oferta; lamentablemente nos bajaron el proyecto.",
            "The offer we extended to you has been withdrawn.",
            "I'm writing to let you know that we won't need to do the interview tomorrow, since we've hired somebody.",
            "Unfortunately you were not successful in securing an interview.",
            "No superaste la entrevista técnica. Podés volver a postularte en seis meses.",
            "Estimado Sergio, agradecemos tu participación en el proceso. Queremos informarte que en esta oportunidad no has sido seleccionado. Tu CV quedará en nuestra base para futuras búsquedas y nos gustaría volver a entrevistarte más adelante.",
            "Sergio, thank you for your patience while we made our decision. It was a tough one: you were our second choice, and our first choice accepted the offer.",
            "We've made an offer to someone and they accepted. I'm sorry it wasn't you this time.",
            "Gracias por presentarte a la entrevista. El resultado fue negativo.",
            "Dear applicant, following your recent interview, the position of Backend Developer has now been offered to and accepted by another candidate.",
            "Te escribo para cancelar la entrevista del jueves. Ya no la necesitamos porque contratamos a alguien.",
            "Hola Sergio, el puesto que te ofrecimos ya no está disponible.",
            "Queríamos ofrecerte el puesto pero la casa matriz lo frenó.",
            "Hola Sergio, el equipo técnico no te recomendó para la entrevista final.",
        ],
    },
    // Ni una cosa ni la otra
    {
        allowed: [],
        texts: [
            "No avanzamos con vos para el rol senior. Te queremos entrevistar para el semi senior.",
            "Join our webinar on Thursday at 3pm: How to ace your interview. Book a time with our coaches.",
            "El candidato elegido va a tener una entrevista final con el CEO la semana próxima.",
            "El rol de Backend se cerró. Tenemos uno de Data Engineer, ¿querés que coordinemos una entrevista?",
            "Me encantaría ofrecerte el puesto ya mismo. Falta que firme el director.",
            "Your application was received after the deadline.",
            "Nos quedamos sin presupuesto para Backend, pero hay una búsqueda de Data. ¿Te interesa que coordinemos una charla?",
            "Te comparto la oferta por si te interesa: Backend Developer, remoto, full time.",
            "En Acme te ofrecemos un contrato por tiempo indeterminado, obra social y home office.",
            "Estamos entrevistando a otros candidatos y la semana próxima te confirmamos.",
            "Me pidieron que te avise que la oferta sale la semana que viene.",
            "Gracias por la entrevista de hoy. Te confirmo antes del viernes.",
            "We're putting the Backend search on hold until March. I'll reach out then to schedule an interview.",
            "Reminder: your profile is 70% complete. Add your portfolio to get more interviews.",
            "Hola Sergio, me pasás el contacto de tu compañero? Lo queremos entrevistar.",
            "The other candidate declined our offer, so we're talking internally about next steps.",
            "Le ofrecimos el puesto a otra persona y todavía no contestó. Te mantengo al tanto.",
            "Hi Sergio, did you get a chance to look at the offer? Let me know if you have questions.",
            "Do you have any other offers at the moment?",
            "El cliente quiere entrevistar a dos personas más antes de decidir.",
            "Your interview feedback was positive. Waiting on the hiring manager.",
            "We'd like to offer you a chance to interview with us.",
            "We'd like to offer you some advice on your resume.",
            "We can't offer you the senior role, but we'd like to offer you a mid-level position.",
            "Lamentablemente no podemos subir la oferta. ¿La aceptás igual?",
            "Si te ofrecemos el puesto, ¿cuánto tardarías en empezar?",
            "Would you accept if we offered you the position?",
            "Hi, I'm organizing interviews with alumni for my podcast. Would you like to have a chat?",
            "Necesito que me confirmes si vas a ir a la entrevista que coordinaste con Pablo.",
            "You missed your interview this morning. Is everything okay?",
            "Antes de la entrevista leé el documento adjunto.",
            "Tu entrevista es la última; después de eso deciden.",
            "Nos complace informarle que su postulación pasó a la siguiente etapa. Pronto recibirá novedades.",
            "I'm pushing for them to offer you the job. Fingers crossed.",
            "Hola Sergio: recibimos tu postulación. ¿Sos familiar de Ana Paz?",
            "Recibimos tu postulación pero el CV está en blanco.",
        ],
    },
    // De la segunda revisión: procesos que siguen, etapas que parecen ofertas y demoras
    {
        allowed: [],
        texts: [
            "Welcome to the team page! Read about our culture.",
            "Tu entrevista fue cancelada.",
            "La búsqueda está cerrada a nuevos postulantes y tu perfil sigue en carrera.",
            "We've filled the other opening on the team, and yours is next.",
            "We've closed the role to new applicants. You are on our shortlist.",
            "No fuiste seleccionada para esta etapa por error; ignorá el mail anterior.",
            "Please ignore our previous email saying you were not selected.",
            "Te mandamos por error un mail que decía que no fuiste seleccionada. Seguís en proceso.",
            "We'd like to schedule an interview with the other candidate first.",
            "Te confirmo la entrevista con el otro candidato, la tuya la vemos después.",
            "Dejemos sin efecto la entrevista programada.",
            "We need to cancel your interview scheduled for tomorrow.",
            "Your interview is cancelled.",
            "Tengo que cancelar la entrevista agendada para mañana.",
            "Do you want to work for the best? Book a time to see how our coaching can help you.",
            "We have not yet selected anyone. You are still in the running.",
            "We haven't been able to move forward yet because of holidays.",
            "No hemos avanzado con el proceso por las fiestas. Retomamos el lunes.",
            "No pudimos avanzar con el proceso esta semana.",
            "No pudimos avanzar con el proceso estos días por vacaciones; retomamos en enero.",
            "We are not moving forward this month due to holidays; we'll resume in January.",
            "We won't be progressing applications until January.",
            "No vamos a continuar la búsqueda durante enero. En febrero retomamos.",
            "No vamos a avanzar en enero; en febrero retomamos con tu perfil.",
            "El puesto no fue elegido por nadie todavía.",
            "Se cerró la vacante de Buenos Aires y abrimos una en Córdoba para vos.",
            "We went with someone external for the lead position; your role as IC stays open.",
            "Hola Martina, ¿cómo estás? Disculpá la demora: no pudimos avanzar con el proceso en las últimas semanas porque la gerenta estuvo de licencia. Retomamos en enero y te escribo.\n\nSaludos,\nLucía",
            "Hola Martina, perdón por la demora. No hemos avanzado con el proceso por las fiestas. Apenas tenga novedades te aviso.",
            "Hi Martina, sorry for the silence. We haven't moved forward with the process because of the holidays. We'll pick things back up in January.",
            "Hi Martina, just a heads up that we're not moving forward with interviews until January because the team is on holiday.",
            "Hi Martina, we won't be moving forward with next steps this month because of year-end closing, but you're still in the process.",
            "Hi Martina,\n\nYou were not selected for the Senior Engineer role, but the team selected you for the Engineer role on the platform squad. I'll call you to explain.\n\nJosh",
            "Hola Martina, para el puesto de Senior no quedaste seleccionada, pero te queremos para el de Semi Senior. Hablemos!",
            "Hola Martina, disculpanos: ayer te llegó por error un mail diciendo que no fuiste seleccionada. Tu postulación sigue en proceso.",
            "Hi Martina, please disregard the earlier email stating that you were not selected. It was sent in error.",
            "Hi Martina, the first position was filled last week. Yours is still open, I'll keep you posted.",
            "We do not have an open role for you yet, but we are opening two in January.",
            "If we no longer considering applicants applies to you, you will be told.",
            "They want to hire you but the budget is not approved.",
            "La empresa te quiere en el equipo, pero falta la aprobación de gerencia.",
            "If selected, la entrevista se realizará el jueves.",
            "Si avanzás, la entrevista se realizará el jueves.",
            "We had hoped to extend an offer for the Designer role, but the budget was cut.",
            "Upload your resume is not required.",
            "La entrevista se pasó para el jueves, pero finalmente se canceló.",
            "No contamos con una vacante que se ajuste a tu perfil en Rosario, pero sí en Córdoba. ¿Te interesa?",
            "The requisition has been closed to new applicants and we are reviewing yours.",
            "Your offer letter from Acme is ready but on hold until budget approval.",
            "Me quedo con tu perfil para otra vacante: ¿te interesa? Decidimos avanzar con otro candidato.",
        ],
    },
    {
        allowed: ["ACTION"],
        texts: [
            "Has sido seleccionada para el puesto de prueba técnica.",
            "We are not able to proceed until you complete the form.",
            "No podemos continuar con tu postulación si no completás el formulario.",
            "Would you like to sign the contract for the talent pool terms?",
            "Please sign the consent contract attached to complete your application.",
        ],
    },
    {
        allowed: ["INTERVIEW"],
        texts: [
            "Hola Martina, quedaste seleccionada para el puesto de Analista en la primera etapa. Ahora sigue una entrevista.",
            "Fuiste seleccionada para el puesto de Analista para participar de una entrevista grupal.",
            "We won't be moving your interview; it stays on Monday at 10.",
            "No vamos a avanzar con la entrevista del lunes, la pasamos al martes.",
            "No vamos a seguir adelante sin hablar con vos: ¿podés mañana?",
            "We cannot move the interview to Friday. Does Thursday still work?",
            "We cannot move the interview to Friday, so Thursday stands.",
            "No podemos mover la entrevista, sigue siendo el jueves.",
            "We are moving forward with candidates who have your skills.",
            "La entrevista de ayer fue muy buena. Te confirmo la entrevista final cuando hable con mi jefe.",
            "Learn how to schedule an interview with our new tool.",
            "Thank you for applying. We'd like to offer you the opportunity to interview for the position.",
            "We're happy to offer you a first interview for this role.",
            "Nos gustaría ofrecerte la posibilidad de una entrevista para el puesto.",
            "Hola Martina,\n\n¡Felicitaciones! Fuiste seleccionada para el puesto de Analista de Marketing para participar de la entrevista grupal del jueves 12 a las 15 hs.\n\nSaludos,\nRRHH",
            "Hola Martina,\n\nQuedaste seleccionada para la posición de Analista en la primera etapa. El próximo paso es una entrevista con el equipo.\n\nSaludos",
            "Estimada Martina: ha sido seleccionada para el puesto de Analista Contable, en la etapa de evaluaciones. Lo esperamos el martes a las 10 hs en nuestras oficinas.",
            "Hola Martina, el puesto que quedó cubierto es el de Rosario. Para el tuyo quiero coordinar una entrevista.",
        ],
    },
    {
        allowed: ["OFFER"],
        texts: [
            "We decided to go with someone with your background. Welcome!",
            "You were not selected for the Senior role but were selected for the Junior role.",
            "No quedaste para Senior. Te ofrecemos el puesto de Junior.",
        ],
    },
    {
        allowed: ["RECEIPT"],
        texts: [
            "Bienvenida al equipo de candidatos de Acme. Tu cuenta fue creada.",
            "Applications for this role closed on Friday. We will review them next week.",
            "The role closed to new applicants yesterday and we are now reviewing your profile.",
            "La convocatoria cerró ayer. Ahora empezamos a revisar los perfiles.",
            "La convocatoria quedó cerrada ayer. Ahora empezamos a revisar los perfiles.",
            "Recibimos tu postulación. No fuiste seleccionada todavía porque recién empezamos.",
            "Hi Martina,\n\nThank you for applying to Halden Group. The application window for this position has now closed and our team is reviewing all applications. We will be in touch within three weeks.\n\nHalden Recruiting",
            "Hi Martina,\n\nApplications for the Business Analyst role are now closed. We are currently reviewing all candidates and expect to contact shortlisted applicants next week.\n\nThanks,\nTalent Team",
            "Hola Martina,\n\nTe contamos que la convocatoria ya está cerrada y estamos evaluando los perfiles. En los próximos días vas a tener novedades.\n\nSaludos,\nRRHH",
        ],
    },
    {
        allowed: ["REJECTION"],
        texts: [
            "The candidate we selected signed the contract, so this is closed.",
            "We'd like to share that the role was offered to another person. We'd love to chat in the future.",
            "Your interview has been cancelled as the position was filled.",
            "Ya no necesitamos coordinar la entrevista.",
            "La vacante fue cubierta internamente.",
        ],
    },
    // Las que más costaron de esa revisión
    {
        allowed: [],
        texts: [
            "Are you available for a call about our premium CV service?",
            "Your application was not selected for automatic rejection.",
            "Nos gustaría contarte algo. ¡Éxitos!",
            "Tu perfil no es el que buscábamos para Backend; es el que buscábamos para Data.",
        ],
    },
    {
        allowed: ["OFFER"],
        texts: [
            "The previous person left the role, position closed on Friday to new applicants, and you're in!",
            "Dejamos de lado a otros: decidimos avanzar con un candidato, vos.",
        ],
    },
    {
        allowed: ["INTERVIEW"],
        texts: [
            "Queremos ofrecerte la vacante de una charla informativa.",
        ],
    },
];
