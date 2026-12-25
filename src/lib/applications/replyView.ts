// Qué dice y qué ofrece la pantalla al pegar la respuesta de una empresa. Puro.
import { companyKey } from "@/lib/ingest/company";
import type { ReplyCandidate } from "./followUpQuery";
import type { ReplyKind } from "./reply";
import type { MatchConfidence } from "./replyMatch";
import type { RecordedReply } from "./replyOutcome";
import { fold } from "./replyText";
import { STATUS_LABELS } from "./status";

/** Lo que puede elegir el usuario: lo que se guarda, y el acuse, que no cambia nada. */
export type ReplyChoice = RecordedReply | "RECEIPT";

export const REPLY_CHOICES: { value: ReplyChoice; label: string }[] = [
    { value: "REJECTION", label: "Un rechazo" },
    { value: "INTERVIEW", label: "Una entrevista" },
    { value: "OFFER", label: "Una oferta" },
    { value: "ACTION", label: "Me piden algo (una prueba, datos, un formulario)" },
    { value: "RECEIPT", label: "Un acuse automático" },
    { value: "OTHER", label: "Otra respuesta" },
];

const GUESSES: Record<Exclude<ReplyKind, "UNKNOWN">, string> = {
    REJECTION: "Parece un rechazo",
    INTERVIEW: "Parece una invitación a una entrevista",
    OFFER: "Parece una oferta",
    ACTION: "Parece que te piden algo",
    RECEIPT: "Parece un acuse automático",
};

const SAVED: Record<RecordedReply, string> = {
    REJECTION: "un rechazo",
    INTERVIEW: "una entrevista",
    OFFER: "una oferta",
    ACTION: "un pedido",
    OTHER: "una respuesta",
};

type Named = Pick<ReplyCandidate, "jobTitle" | "company">;

export const candidateName = ({ company, jobTitle }: Named) => (company ? `${company} (${jobTitle})` : jobTitle);

/** Lo primero que se lee después de reconocer. `application` es la que quedó elegida, si hay una. */
export function replyHeadline(kind: ReplyKind, application: Named | null): string {
    if (kind === "UNKNOWN") {
        const unsure = "no me doy cuenta de qué tipo de respuesta es.";
        return application ? `Parece de ${candidateName(application)}, pero ${unsure}` : `N${unsure.slice(1)}`;
    }
    if (!application) return `${GUESSES[kind]}.`;
    return `${GUESSES[kind]} ${application.company ? "de" : "por"} ${candidateName(application)}.`;
}

/** Lo que queda a la vista después de confirmar, al lado de "Deshacer" si se puede. */
export function savedReplyText(reply: RecordedReply, { company, jobTitle }: Named, { alreadySaved, canUndo } = { alreadySaved: false, canUndo: false }): string {
    const from = company ? `de ${company}` : `por ${jobTitle}`;
    if (alreadySaved) return `Ya habías anotado una respuesta igual ${from} hace un momento.${canUndo ? " Si la deshacés, se borra la que ya estaba." : ""}`;
    // "Globex S.A." ya trae su punto
    return `Anotaste ${SAVED[reply]} ${from}`.replace(/\.?$/, ".");
}

/** Qué va a pasar al confirmar, o qué falta elegir. */
export function replyEffect(choice: ReplyChoice | null, application: ReplyCandidate | null): string {
    if (choice === "RECEIPT") return "Es un acuse automático: no cambia nada.";
    if (!choice) return application ? "Elegí qué te contestaron." : "Elegí qué te contestaron y de qué postulación es.";
    if (!application) return "Elegí de qué postulación es.";

    const name = candidateName(application);
    const { status } = application;
    if (choice === "REJECTION") return `${name} pasa a "${STATUS_LABELS.REJECTED}" y queda anotada la respuesta.`;
    if (choice === "INTERVIEW" && status !== "INTERVIEW") return `${name} pasa a "${STATUS_LABELS.INTERVIEW}" y queda anotada la respuesta.`;
    if (status === "NO_RESPONSE") return `${name} estaba en "${STATUS_LABELS.NO_RESPONSE}": se vuelve a abrir y queda anotada la respuesta.`;
    return `En ${name} queda anotada la respuesta. El estado no cambia.`;
}

/**
 * Las postulaciones que se ofrecen y la que queda elegida: solo una segura, o la de la tarjeta desde donde se pegó el
 * mail (`fixed`). `conflict` es otra que el mail nombra con seguridad cuando se pegó en la tarjeta equivocada.
 */
export function replyOptions(
    candidates: ReplyCandidate[],
    matches: { id: string; confidence: MatchConfidence }[],
    fixed: ReplyCandidate | null
): { options: ReplyCandidate[]; selected: string | null; conflict: ReplyCandidate | null } {
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    const sureId = matches.find(({ confidence }) => confidence === "HIGH")?.id;
    const sure = (sureId && byId.get(sureId)) || null;
    if (fixed) {
        const conflict = sure && sure.id !== fixed.id ? sure : null;
        return { options: conflict ? [fixed, conflict] : [fixed], selected: fixed.id, conflict };
    }
    return { options: matches.flatMap(({ id }) => byId.get(id) ?? []), selected: sure?.id ?? null, conflict: null };
}

/** Las que tienen todas las palabras buscadas, en la empresa o en el puesto. */
export function findCandidates(candidates: ReplyCandidate[], query: string): ReplyCandidate[] {
    const words = fold(query).split(/\s+/).filter(Boolean);
    return candidates.filter(({ company, jobTitle }) => {
        const text = fold(`${company ?? ""} ${jobTitle}`);
        return words.every((word) => text.includes(word));
    });
}

/**
 * Las de una empresa de la que se sabe el nombre o una parte, y con `jobTitle`, solo las que además lo nombran. En una
 * sin empresa cargada se busca en el puesto, que a veces la dice.
 */
export function findByCompany(candidates: ReplyCandidate[], company: string, jobTitle = ""): ReplyCandidate[] {
    const wanted = companyKey(company);
    if (!wanted) return [];
    return findCandidates(
        candidates.filter((candidate) => companyKey(candidate.company ?? candidate.jobTitle)?.includes(wanted)),
        jobTitle
    );
}
