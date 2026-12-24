import "server-only";

import prisma from "@/lib/prisma";
import { LIMITS } from "@/lib/validation";
import { FOLLOW_UP_STATUSES, canCloseWithoutReply, followUpState, type FollowUpState } from "./followUp";
import { AWAITING_REPLY_STATUSES } from "./replyOutcome";

/** El estado del seguimiento como viaja al navegador: con las fechas en texto ISO. */
export type FollowUpItemState = Omit<FollowUpState, "dueAt" | "interviewAt"> & { dueAt: string | null; interviewAt: string | null };

export interface FollowUpItem {
    id: string;
    jobTitle: string;
    company: string | null;
    link: string | null;
    status: string;
    appliedAt: string;
    /** El mail del último contacto que el usuario cargó en la postulación, de los que tienen mail. */
    contactEmail: string | null;
    /** Si se puede cerrar junto con otras (canCloseWithoutReply). El servidor lo vuelve a comprobar al cerrar. */
    closable: boolean;
    state: FollowUpItemState;
}

/**
 * Las postulaciones del perfil que llevan seguimiento, cada una con su estado. Es una sola lectura con el tope de
 * postulaciones por perfil y sin los textos largos (descripción, carta, notas): el estado sale del historial, así
 * que no se puede filtrar en la base. Lo que llega al navegador lo recorta `groupFollowUps`.
 */
export async function findFollowUps(profileId: string, now: Date): Promise<FollowUpItem[]> {
    const applications = await prisma.jobApplication.findMany({
        where: { profileId, status: { in: [...FOLLOW_UP_STATUSES] }, appliedAt: { not: null } },
        orderBy: [{ appliedAt: "desc" }, { id: "asc" }],
        take: LIMITS.applicationsPerProfile,
        select: {
            id: true,
            jobTitle: true,
            company: true,
            link: true,
            status: true,
            appliedAt: true,
            events: { select: { type: true, status: true, occurredAt: true, approximate: true } },
            interviews: { select: { startsAt: true, createdAt: true } },
            contacts: { where: { email: { not: null } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { email: true } },
        },
    });

    return applications.flatMap(({ events, interviews, contacts, appliedAt, ...app }) => {
        const state = followUpState({ status: app.status, appliedAt, events, interviews }, now);
        if (!state || !appliedAt) return [];
        return {
            ...app,
            appliedAt: appliedAt.toISOString(),
            contactEmail: contacts[0]?.email ?? null,
            closable: canCloseWithoutReply({ status: app.status, appliedAt, events }, now),
            state: { ...state, dueAt: state.dueAt?.toISOString() ?? null, interviewAt: state.interviewAt?.toISOString() ?? null },
        };
    });
}

/** Una postulación que puede recibir una respuesta de la empresa, para reconocerla en el mail o elegirla a mano. */
export interface ReplyCandidate {
    id: string;
    jobTitle: string;
    company: string | null;
    status: string;
    appliedAt: string | null;
}

const awaitingReply = (profileId: string) => ({ profileId, status: { in: [...AWAITING_REPLY_STATUSES] } });

/** Las del perfil que pueden recibir una respuesta, de la más nueva a la más vieja. */
export async function findReplyCandidates(profileId: string): Promise<ReplyCandidate[]> {
    const applications = await prisma.jobApplication.findMany({
        where: awaitingReply(profileId),
        orderBy: [{ appliedAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
        take: LIMITS.applicationsPerProfile,
        select: { id: true, jobTitle: true, company: true, status: true, appliedAt: true },
    });
    return applications.map((application) => ({ ...application, appliedAt: application.appliedAt?.toISOString() ?? null }));
}

/** Si hay alguna de esas. */
export async function hasReplyCandidates(profileId: string): Promise<boolean> {
    return (await prisma.jobApplication.findFirst({ where: awaitingReply(profileId), select: { id: true } })) !== null;
}
