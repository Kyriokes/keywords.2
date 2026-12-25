// Los 70 mails que escribió quien revisó el reconocimiento, sin mirar las reglas. Las empresas y las personas son
// inventadas. La primera medición dio 48 bien, 22 "no sé" y 0 mal; después se sumaron frases que salieron de acá, así
// que ya no miden cuánto reconoce un mail nuevo: sirven para notar si un cambio lo empeora.
import type { ReplyKind } from "../reply";

export const MEASURED_REPLIES: { id: string; kind: ReplyKind; text: string }[] = [
    {
        id: "R01",
        kind: "REJECTION",
        text: `Hola Martina,

Esperamos que te encuentres muy bien. Queremos agradecerte por el tiempo que dedicaste a postularte a la posición de Analista de Marketing en Grupo Andino.

Luego de evaluar tu perfil, te informamos que en esta oportunidad decidimos avanzar con otros candidatos cuya experiencia se ajusta más a lo que estamos buscando.

Vamos a conservar tu CV en nuestra base de datos para futuras búsquedas.

Saludos,
Equipo de Talento
Grupo Andino`,
    },
    {
        id: "R02",
        kind: "REJECTION",
        text: `Hola Martina, ¿cómo estás?

Te escribo para contarte que cerramos la búsqueda de Diseñador/a UX y finalmente quedó seleccionada otra persona. Fue una decisión difícil porque nos gustó mucho charlar con vos.

Te deseo muchos éxitos y ojalá nos volvamos a cruzar.

Abrazo,
Caro`,
    },
    {
        id: "R03",
        kind: "REJECTION",
        text: `Estimada Martina:

Gracias por tu interés en formar parte de Banco del Litoral. Lamentablemente, tu postulación no ha sido seleccionada para continuar en el proceso de selección para el puesto de Analista Funcional.

Te invitamos a seguir visitando nuestro portal de empleos, donde publicamos nuevas oportunidades periódicamente.

Atentamente,
Recursos Humanos

Este es un mensaje automático, por favor no respondas a este correo.`,
    },
    {
        id: "R04",
        kind: "REJECTION",
        text: `Hola Martina!

Gracias por haber participado del proceso para Product Manager. Te queríamos avisar que en esta ocasión no vamos a seguir adelante con tu candidatura.

Si te interesa recibir feedback, respondé este mail y coordinamos.

¡Éxitos!
Sofi - People @ Kiwo`,
    },
    {
        id: "R05",
        kind: "REJECTION",
        text: `Buenas tardes Martina,

Te agradecemos el tiempo que nos dedicaste en las entrevistas. Después de analizarlo con el equipo, resolvimos continuar el proceso con otro perfil con más experiencia en B2B.

Nos encantaría mantenernos en contacto por futuras posiciones.

Saludos cordiales,
Federico Ruiz
Talent Acquisition

El lun, 2 nov 2026 a las 10:12, Martina López <martina@example.com> escribió:
> Hola Federico, muchas gracias por la entrevista de ayer. Quedo atenta a los próximos pasos.
> Saludos, Martina`,
    },
    {
        id: "R06",
        kind: "REJECTION",
        text: `Hola Martina,

Gracias por postularte a Desarrollador/a Frontend en Nubelia. Recibimos una gran cantidad de postulaciones y, tras revisarlas, lamentamos informarte que no continuarás en el proceso.

Esto no significa que no valoremos tu perfil: te animamos a postularte a otras búsquedas que publiquemos.

Muchas gracias,
El equipo de Nubelia`,
    },
    {
        id: "R07",
        kind: "REJECTION",
        text: `Hola Martina, te cuento que el cliente decidió avanzar con otro candidato. Me quedo con tu perfil para otras búsquedas, seguro surge algo. Gracias por la buena onda!
Nico`,
    },
    {
        id: "R08",
        kind: "REJECTION",
        text: `Estimada Martina,

Le agradecemos su interés en la vacante de Coordinadora de Logística. Le comunicamos que la vacante ya ha sido cubierta, por lo que damos por finalizado el proceso.

Agradecemos su participación y le deseamos éxito en su búsqueda laboral.

Cordialmente,
Gerencia de RRHH

Aviso de confidencialidad: este mensaje y sus adjuntos son confidenciales y están dirigidos exclusivamente a su destinatario.`,
    },
    {
        id: "R09",
        kind: "REJECTION",
        text: `Hola Martina,

Gracias por tu paciencia. Por cambios internos de presupuesto, la búsqueda de Data Analyst quedó cancelada y no vamos a cubrir la posición por el momento.

Si se vuelve a abrir te contactamos.

Saludos,
Lucía`,
    },
    {
        id: "R10",
        kind: "REJECTION",
        text: `Hola Martina,

Queríamos agradecerte por completar el challenge técnico. Lo revisamos con el equipo y en esta instancia decidimos no avanzar con tu postulación.

Valoramos mucho el esfuerzo y te deseamos lo mejor.

Saludos,
Equipo de Ingeniería de Tundra`,
    },
    {
        id: "R11",
        kind: "REJECTION",
        text: `¡Hola, Martina!

Tu candidatura para la vacante de Asistente Administrativa ha sido descartada por la empresa Servicios Rivadavia.

No te desanimes: hay miles de ofertas esperándote.

Ver ofertas similares

Has recibido este correo porque estás registrada en EmpleosYa. Darse de baja | Política de privacidad`,
    },
    {
        id: "R12",
        kind: "REJECTION",
        text: `Hola Martina, buen día. Espero que andes bien.

Respecto a tu postulación para Community Manager, en este momento no contamos con una vacante que se ajuste a tu perfil. Guardamos tus datos para próximas oportunidades.

Muchas gracias por pensar en nosotros.`,
    },
    {
        id: "R13",
        kind: "REJECTION",
        text: `Hi Martina,

Thank you for your interest in the Senior Frontend Engineer position at Brightwell. We appreciate the time you took to apply.

Unfortunately, we have decided to move forward with other candidates whose qualifications more closely match our needs at this time.

We encourage you to apply for future openings that fit your skills.

Best regards,
Brightwell Talent Team`,
    },
    {
        id: "R14",
        kind: "REJECTION",
        text: `Dear Martina,

Thank you for taking the time to interview with us for the Product Designer role. It was a pleasure getting to know you.

After careful consideration, we will not be moving forward with your application. This was a very difficult decision given the high calibre of candidates.

We wish you every success in your job search.

Kind regards,
Hannah Cole
People Partner, Lumenix`,
    },
    {
        id: "R15",
        kind: "REJECTION",
        text: `Hi Martina,

Thanks for applying to Tidemark. We've reviewed your application for Data Engineer and we won't be progressing it any further on this occasion.

Due to the volume of applications we receive, we are unable to provide individual feedback.

Thanks,
Tidemark Recruiting

This is an automated message. Please do not reply.`,
    },
    {
        id: "R16",
        kind: "REJECTION",
        text: `Hey Martina - quick update: the hiring manager went with someone else for this one. You interviewed really well and I'd love to keep you in mind for other roles. Sorry it's not better news!

Josh`,
    },
    {
        id: "R17",
        kind: "REJECTION",
        text: `Dear Martina López,

Thank you for your application for the position of Marketing Specialist (Ref. 20418).

We regret to inform you that you have not been selected for an interview.

We will retain your details in accordance with our privacy policy.

Yours sincerely,
Human Resources
Ostrava Foods Ltd
Registered in England and Wales No. 0482211`,
    },
    {
        id: "R18",
        kind: "REJECTION",
        text: `Hi Martina,

Thank you for your interest in Corvida. The position you applied for, Customer Success Manager, has been filled.

Please keep an eye on our careers page for new opportunities.

The Corvida Team`,
    },
    {
        id: "R19",
        kind: "REJECTION",
        text: `Hi Martina,

I wanted to follow up on our conversation last week. We really enjoyed meeting you, but we've decided to pursue another candidate whose background is a closer fit.

If a role opens up in the future I'd love to reconnect.

Best,
Priya

On Tue, Nov 3, 2026 at 4:02 PM Martina López <martina@example.com> wrote:
> Hi Priya, thanks again for the interview! I'm very excited about the next steps.`,
    },
    {
        id: "R20",
        kind: "REJECTION",
        text: `Hello Martina,

Thank you for giving us the opportunity to consider you for employment with Fenwick & Co. We have reviewed your background and qualifications and find that we do not have an appropriate position for you at this time.

We appreciate your interest and wish you success in your career.

Sincerely,
Talent Acquisition`,
    },
    {
        id: "R21",
        kind: "REJECTION",
        text: `Hi Martina,

Thanks for completing the take-home assignment. Unfortunately you were not selected to move on to the next round.

We know how much work goes into these exercises and we're grateful for your time.

Best,
Stackbird Hiring Team`,
    },
    {
        id: "R22",
        kind: "REJECTION",
        text: `Dear Candidate,

We are writing to let you know that the requisition for Business Analyst has been closed and we are no longer considering applicants for this role.

Thank you for your interest in Halden Group.

Halden Group is an equal opportunity employer.
Unsubscribe | Privacy notice`,
    },
    {
        id: "R23",
        kind: "REJECTION",
        text: `Hi Martina,

Thank you for your patience while we reviewed your application to the QA Engineer role. While your experience is impressive, we have chosen not to proceed with your candidacy at this time.

We will keep your resume on file.

Warm regards,
Olivia`,
    },
    {
        id: "R24",
        kind: "REJECTION",
        text: `Hi Martina,

We appreciate your interest in joining Palisade. After reviewing your resume, we've determined that your experience is not the right match for this role.

Best of luck with your search!

Palisade Recruiting`,
    },
    {
        id: "R25",
        kind: "REJECTION",
        text: `Hi Martina, thanks for your application to Growth Lead at Moss & Pine. We had a very competitive pool and regrettably won't be inviting you to interview this time.

We hope you'll consider us again.

Moss & Pine People Team`,
    },
    {
        id: "I01",
        kind: "INTERVIEW",
        text: `Hola Martina, ¿cómo estás?

Mi nombre es Julieta y soy recruiter en Grupo Andino. Vimos tu postulación para Analista de Marketing y nos gustaría invitarte a una entrevista virtual.

¿Tenés disponibilidad el jueves 12 a las 15 hs o el viernes por la mañana?

Quedo atenta,
Julieta`,
    },
    {
        id: "I02",
        kind: "INTERVIEW",
        text: `Hola Martina!

Nos gustó mucho tu perfil. Queremos coordinar una primera charla de 30 minutos por Google Meet para conocerte y contarte más del rol.

Podés elegir el horario que te quede cómodo acá: https://calendly.com/kiwo/intro

¡Gracias!
Sofi`,
    },
    {
        id: "I03",
        kind: "INTERVIEW",
        text: `Estimada Martina:

Nos complace informarle que ha sido preseleccionada para la siguiente etapa del proceso. La entrevista se realizará el día martes 17 de noviembre a las 10:00 hs en nuestras oficinas de Av. Corrientes 1234, piso 5.

Por favor, confirme su asistencia respondiendo a este correo.

Atentamente,
Recursos Humanos
Banco del Litoral`,
    },
    {
        id: "I04",
        kind: "INTERVIEW",
        text: `Hola Martina, perdón pero se me complicó la agenda de mañana. ¿Podemos reprogramar la entrevista para el lunes a las 11? Avisame si te sirve.

Gracias!
Federico`,
    },
    {
        id: "I05",
        kind: "INTERVIEW",
        text: `Buenas Martina! Te hablo por la búsqueda de Frontend. Me gustaría agendar una llamada corta esta semana para contarte del proyecto. ¿Qué días y horarios te quedan bien?

Saludos, Nico`,
    },
    {
        id: "I06",
        kind: "INTERVIEW",
        text: `Hola Martina,

¡Buenas noticias! Pasaste a la próxima etapa: la entrevista técnica con el equipo de ingeniería. Va a durar una hora y va a ser por Zoom.

Decinos tres opciones de horario para la semana que viene y te mandamos la invitación.

Saludos,
Equipo de Nubelia`,
    },
    {
        id: "I07",
        kind: "INTERVIEW",
        text: `Hola Martina,

Te confirmo la entrevista del miércoles 18/11 a las 16 hs con Lucía Paz, Gerenta de Datos.

Link de la reunión: https://meet.google.com/abc-defg-hij

Cualquier cosa me avisás.
Saludos`,
    },
    {
        id: "I08",
        kind: "INTERVIEW",
        text: `Hi Martina,

Thank you for applying to Brightwell. We were impressed by your background and would like to invite you to interview for the Senior Frontend Engineer position.

Please use the link below to schedule a time that works for you:
https://calendly.com/brightwell/interview

Best,
Brightwell Talent Team`,
    },
    {
        id: "I09",
        kind: "INTERVIEW",
        text: `Hey Martina,

Thanks for your application! I'd love to set up a quick 20-minute call to learn more about you and tell you about the role. Are you free Thursday or Friday afternoon?

Cheers,
Josh`,
    },
    {
        id: "I10",
        kind: "INTERVIEW",
        text: `Dear Martina,

We are pleased to let you know that you have been shortlisted for the next stage. Your interview is scheduled for Tuesday, November 17 at 2:00 PM GMT via Microsoft Teams.

Please let us know if you need any adjustments.

Kind regards,
Hannah Cole

This email and any attachments are confidential and intended solely for the addressee.`,
    },
    {
        id: "I11",
        kind: "INTERVIEW",
        text: `Hi Martina,

Unfortunately our engineering manager is out sick and we need to reschedule your interview tomorrow. Would Monday at 10am or Tuesday at 3pm work instead?

Apologies for the inconvenience,
Priya`,
    },
    {
        id: "I12",
        kind: "INTERVIEW",
        text: `Hi Martina,

Great news! The team enjoyed speaking with you and would like to move you to the final round. This will be a 2-hour onsite with the product and design leads.

Could you share your availability for next week?

Thanks,
Olivia`,
    },
    {
        id: "I13",
        kind: "INTERVIEW",
        text: `Hi Martina,

Thank you for your interest in Tidemark. The next step in our process is a phone screen with one of our recruiters. Please select a time slot here: https://tidemark.example/schedule

We look forward to speaking with you.

Tidemark Recruiting`,
    },
    {
        id: "I14",
        kind: "INTERVIEW",
        text: `Invitation: Interview - Martina López / Stackbird
When: Wed Nov 18, 2026 11:00am – 12:00pm (ART)
Where: https://zoom.us/j/99887766
Organizer: hiring@stackbird.example

Hi Martina, looking forward to chatting with you!`,
    },
    {
        id: "I15",
        kind: "INTERVIEW",
        text: `Hola Martina, ¿todo bien?

La entrevista con el cliente se pasó para el jueves a las 9:30. El link es el mismo. ¿Me confirmás que podés?

Abrazo
Nico`,
    },
    {
        id: "O01",
        kind: "OFFER",
        text: `Hola Martina,

¡Felicitaciones! Nos alegra mucho contarte que queremos ofrecerte el puesto de Analista de Marketing en Grupo Andino.

Adjuntamos la propuesta con las condiciones de contratación. Tenés tiempo hasta el viernes para responder.

Saludos,
Julieta`,
    },
    {
        id: "O02",
        kind: "OFFER",
        text: `Hola Martina, tengo buenas noticias: quedaste! La empresa te quiere en el equipo y la propuesta es de 2.800.000 brutos más prepaga. Llamame cuando puedas así lo hablamos.

Nico`,
    },
    {
        id: "O03",
        kind: "OFFER",
        text: `Estimada Martina:

Nos complace comunicarle que ha sido seleccionada para ocupar el puesto de Analista Funcional. Adjuntamos la carta oferta para su revisión y firma.

La fecha de ingreso prevista es el 1 de diciembre.

Atentamente,
Recursos Humanos
Banco del Litoral`,
    },
    {
        id: "O04",
        kind: "OFFER",
        text: `Dear Martina,

Congratulations! We are delighted to offer you the position of Senior Frontend Engineer at Brightwell.

Your starting salary will be $85,000 per year. Please review the attached offer letter and return a signed copy by November 20.

Welcome aboard!
Hannah Cole`,
    },
    {
        id: "O05",
        kind: "OFFER",
        text: `Hi Martina,

The whole team loved meeting you and we'd like to extend an offer for the Product Designer role. I've attached the details, including salary, equity and benefits.

Let me know if you have any questions.

Best,
Priya`,
    },
    {
        id: "O06",
        kind: "OFFER",
        text: `Hi Martina, great news - they want to hire you! Offer is 4,500 USD/month as a contractor, starting Dec 1. Can you talk today to go over it?

Josh`,
    },
    {
        id: "O07",
        kind: "OFFER",
        text: `Hi Martina,

Your offer letter from Stackbird is ready to sign. Please review and sign the document via DocuSign by Friday, November 20.

REVIEW DOCUMENT

Do not share this email. This message contains a secure link to DocuSign.`,
    },
    {
        id: "Q01",
        kind: "ACTION",
        text: `Hola Martina,

Gracias por postularte a Desarrollador/a Frontend. Como siguiente paso te pedimos que completes una prueba técnica. Tenés 5 días para entregarla desde que recibís este correo.

Link al ejercicio: https://github.com/nubelia/challenge

¡Éxitos!
Equipo de Nubelia`,
    },
    {
        id: "Q02",
        kind: "ACTION",
        text: `Hola Martina, ¿cómo va?

Para poder avanzar con tu postulación necesito que me pases tu remuneración pretendida y tu CV actualizado.

Gracias!
Caro`,
    },
    {
        id: "Q03",
        kind: "ACTION",
        text: `Estimada Martina:

Para continuar con el proceso de selección, le solicitamos que complete el siguiente formulario con sus datos personales antes del 15 de noviembre:
https://forms.gle/abc123

Muchas gracias.
Recursos Humanos`,
    },
    {
        id: "Q04",
        kind: "ACTION",
        text: `Hola Martina,

Te enviamos un test psicotécnico online. Por favor realizalo dentro de las próximas 48 horas ingresando al siguiente enlace.

COMENZAR TEST

Saludos,
Selección - Servicios Rivadavia`,
    },
    {
        id: "Q05",
        kind: "ACTION",
        text: `Hi Martina,

Thank you for applying to Stackbird. As a next step, we'd like you to complete an online coding assessment on HackerRank. The test takes about 90 minutes and must be completed within 7 days.

START TEST

Good luck!
Stackbird Hiring Team`,
    },
    {
        id: "Q06",
        kind: "ACTION",
        text: `Hi Martina,

Thanks for your application. Before we move forward, could you please send us your salary expectations, notice period and work authorization status?

Thanks,
Olivia`,
    },
    {
        id: "Q07",
        kind: "ACTION",
        text: `Hello Martina,

Your application for Customer Success Manager is incomplete. Please log in to your candidate profile and upload your resume and a cover letter to finish your application.

Corvida Careers
This mailbox is not monitored.`,
    },
    {
        id: "Q08",
        kind: "ACTION",
        text: `Hi Martina,

We enjoyed our chat! As discussed, attached is the take-home exercise. Please send it back by Monday. It shouldn't take you more than 3 hours.

Best,
Priya`,
    },
    {
        id: "A01",
        kind: "RECEIPT",
        text: `Hola Martina,

Recibimos tu postulación para Analista de Marketing. Nuestro equipo la va a revisar y, si tu perfil se ajusta a la búsqueda, nos vamos a poner en contacto con vos.

¡Gracias por tu interés en Grupo Andino!

Este es un correo automático, no lo respondas.`,
    },
    {
        id: "A02",
        kind: "RECEIPT",
        text: `¡Tu postulación fue enviada con éxito!

Puesto: Asistente Administrativa
Empresa: Servicios Rivadavia

Podés seguir el estado de tu postulación desde tu cuenta de EmpleosYa.

Darse de baja | Términos y condiciones`,
    },
    {
        id: "A03",
        kind: "RECEIPT",
        text: `Estimada Martina:

Gracias por postularte a Banco del Litoral. Hemos recibido correctamente tu CV y será evaluado por nuestro equipo de selección. En caso de avanzar, te contactaremos para una entrevista.

Atentamente,
Recursos Humanos`,
    },
    {
        id: "A04",
        kind: "RECEIPT",
        text: `Hola Martina, gracias por aplicar a Kiwo 🙌

Ya tenemos tus datos. Leemos todas las postulaciones y tratamos de responder en 2 semanas. Si no tenés novedades en ese plazo, significa que en esta ocasión no avanzamos con tu perfil.

Equipo de People`,
    },
    {
        id: "A05",
        kind: "RECEIPT",
        text: `Hola Martina:

Confirmamos la recepción de tu candidatura para el puesto de Data Analyst. Vamos a analizar tu perfil y te avisaremos sobre los próximos pasos.

Saludos,
Tundra`,
    },
    {
        id: "A06",
        kind: "RECEIPT",
        text: `Hi Martina,

Thank you for applying to Brightwell! We've received your application for Senior Frontend Engineer and our team will review it shortly.

If your qualifications match our needs, we will contact you to schedule an interview.

Brightwell Talent Team`,
    },
    {
        id: "A07",
        kind: "RECEIPT",
        text: `Your application was sent to Lumenix

Product Designer
Lumenix · London (Hybrid)
Applied on November 4, 2026

Now, take these next steps for more success
View similar jobs

This email was intended for Martina López. Unsubscribe · Help`,
    },
    {
        id: "A08",
        kind: "RECEIPT",
        text: `Dear Martina,

This is to confirm that we have received your application for the position of Business Analyst. Due to the high volume of applications, only shortlisted candidates will be contacted.

Thank you for your interest in Halden Group.

Halden Group is an equal opportunity employer.`,
    },
    {
        id: "A09",
        kind: "RECEIPT",
        text: `Hi Martina,

Thanks for your interest in Tidemark. Your application has been successfully submitted. You can check its status at any time from your candidate home.

Please do not reply to this email.
Tidemark Recruiting`,
    },
    {
        id: "A10",
        kind: "RECEIPT",
        text: `Hello Martina,

We got your application - thank you! A real human will read it. If there's a fit, we'll be in touch about next steps. If we don't get back to you within three weeks, unfortunately we won't be moving forward this time.

The Moss & Pine People Team`,
    },
    {
        id: "U01",
        kind: "UNKNOWN",
        text: `Hola Martina, ¿cómo estás? Te quería avisar que seguimos evaluando candidatos y que el proceso se está demorando un poco más de lo previsto. Apenas tenga novedades te escribo.

Saludos,
Lucía`,
    },
    {
        id: "U02",
        kind: "UNKNOWN",
        text: `Hi Martina,

Unfortunately the Senior role has been filled, but we think you'd be a great fit for a mid-level position on the same team. Would you be open to a call this week to discuss it?

Best,
Olivia`,
    },
    {
        id: "U03",
        kind: "UNKNOWN",
        text: `Hola Martina! ¿Seguís interesada en la posición? Avisame.
Caro`,
    },
    {
        id: "U04",
        kind: "UNKNOWN",
        text: `Hi Martina, the role is on hold while we sort out headcount for next year. I'll let you know as soon as I hear something.

Josh`,
    },
    {
        id: "U05",
        kind: "UNKNOWN",
        text: `Hola Martina,

Por el momento no vamos a avanzar con la posición de Product Manager, pero nos gustaría invitarte a una entrevista para Product Owner. ¿Te interesa?

Sofi`,
    },
];
