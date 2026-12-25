// Las entrevistas y los contactos de una postulación como los ve la pantalla. Puro.
import { instantToWall, wallToInstant, type WallInstant } from "@/lib/zonedTime";
import type { ContactRole, InterviewOutcome } from "./interviewKinds";
import { fold } from "./replyText";

/** Una entrevista como viaja al navegador: con el instante en texto ISO. */
export interface InterviewItem {
    id: string;
    round: number;
    startsAt: string;
    /** La zona de la empresa. */
    timeZone: string;
    durationMinutes: number | null;
    platform: string | null;
    meetingUrl: string | null;
    notes: string | null;
    outcome: string | null;
}

export interface ContactItem {
    id: string;
    company: string;
    name: string;
    email: string | null;
    role: string;
    applicationId: string | null;
}

/** Lo que se cargó en una postulación. Las entrevistas van por fecha y los contactos, por cuándo se cargaron. */
export interface ApplicationPeople {
    interviews: InterviewItem[];
    contacts: ContactItem[];
}

export const OUTCOME_LABELS: Record<InterviewOutcome, string> = {
    PENDING: "Espero el resultado",
    PASSED: "La pasé",
    REJECTED: "No la pasé",
};

export const CONTACT_ROLE_LABELS: Record<ContactRole, string> = {
    RECRUITER: "Recursos humanos",
    HIRING_MANAGER: "Responsable del puesto",
    INTERVIEWER: "Entrevista",
    OTHER: "Otro",
};

/** Lo que dura en el calendario una entrevista sin duración cargada. */
export const DEFAULT_DURATION_MINUTES = 60;

/** Los estados en los que se puede cargar una entrevista: enviadas que no fueron rechazadas. */
const INTERVIEW_STATUSES: readonly string[] = ["APPLIED", "NO_RESPONSE", "INTERVIEW"];

export function canAddInterview(status: string): boolean {
    return INTERVIEW_STATUSES.includes(status);
}

const startOf = ({ startsAt }: InterviewItem) => Date.parse(startsAt);
/** Cuándo termina, en milisegundos: sin duración cargada, la de siempre. */
export const endOf = (item: InterviewItem) => startOf(item) + (item.durationMinutes ?? DEFAULT_DURATION_MINUTES) * 60_000;

/** La que se muestra primero (la próxima o la que está en curso; si ya pasaron todas, la última) y las demás. */
export function splitInterviews(items: InterviewItem[], now: number): { main: InterviewItem | null; others: InterviewItem[] } {
    const sorted = [...items].sort((a, b) => startOf(a) - startOf(b));
    const main = sorted.find((item) => endOf(item) > now) ?? sorted.at(-1) ?? null;
    return { main, others: sorted.filter((item) => item !== main).reverse() };
}

export function nextRound(items: Pick<InterviewItem, "round">[]): number {
    return items.reduce((max, { round }) => Math.max(max, round), 0) + 1;
}

/**
 * El instante de lo escrito en el formulario ("2026-11-01T01:30" en su zona). `known` son los que ya se saben, el de la
 * entrevista que se edita o el de la invitación: mientras lo escrito siga siendo esa hora, vale ese exacto. Si no, de
 * una hora que se repite quedaría siempre la primera.
 */
export function findStart(wall: string, timeZone: string, known: Date[]): WallInstant | null {
    const found = wallToInstant(wall, timeZone);
    const exact = found && known.find((at) => instantToWall(at, timeZone) === wall);
    return exact ? { at: exact, kind: "EXACT" } : found;
}

/** Cómo se llama en el calendario. */
export function interviewTitle({ jobTitle, company }: { jobTitle: string; company: string | null }, round: number): string {
    return `Entrevista: ${jobTitle}${company ? ` en ${company}` : ""}${round > 1 ? ` (ronda ${round})` : ""}`;
}

export function icsFileName({ company, jobTitle }: { jobTitle: string; company: string | null }): string {
    const name = fold(company ?? jobTitle).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
    return name ? `entrevista-${name}.ics` : "entrevista.ics";
}

type ContactKey = { company: string; email: string | null };

const contactKey = ({ company, email }: ContactKey) => `${email?.trim().toLowerCase()}|${fold(company).trim()}`;

/** El contacto que ya tiene ese mail en esa empresa, sin contar el que se está editando. */
export function findRepeatedContact<T extends ContactKey & { id: string }>(contacts: T[], input: ContactKey, editedId?: string): T | null {
    if (!input.email) return null;
    const key = contactKey(input);
    return contacts.find((contact) => contact.email !== null && contact.id !== editedId && contactKey(contact) === key) ?? null;
}
