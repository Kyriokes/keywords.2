import "server-only";

import prisma from "@/lib/prisma";
import { LIMITS } from "@/lib/validation";
import type { ApplicationPeople, ContactItem } from "./interview";

export interface PeopleData {
    /** Lo cargado en cada postulación. Las que no tienen nada no están. */
    byApplication: Record<string, ApplicationPeople>;
    /** Los contactos que quedaron sin postulación, porque se borró. */
    loose: ContactItem[];
}

/** Las entrevistas y los contactos de esas postulaciones del perfil. */
export async function findApplicationPeople(profileId: string, applicationIds: string[]): Promise<PeopleData> {
    const [interviews, contacts] = await Promise.all([
        prisma.interview.findMany({
            where: { profileId, applicationId: { in: applicationIds } },
            orderBy: [{ startsAt: "asc" }, { id: "asc" }],
            select: {
                id: true, round: true, startsAt: true, timeZone: true, durationMinutes: true, platform: true, meetingUrl: true, notes: true, outcome: true,
                applicationId: true,
            },
        }),
        prisma.contact.findMany({
            where: { profileId, OR: [{ applicationId: { in: applicationIds } }, { applicationId: null }] },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: LIMITS.contactsPerProfile,
            select: { id: true, company: true, name: true, email: true, role: true, applicationId: true },
        }),
    ]);

    const byApplication: PeopleData["byApplication"] = {};
    const of = (applicationId: string) => (byApplication[applicationId] ??= { interviews: [], contacts: [] });
    for (const { applicationId, startsAt, ...interview } of interviews) {
        of(applicationId).interviews.push({ ...interview, startsAt: startsAt.toISOString() });
    }
    const loose: ContactItem[] = [];
    for (const contact of contacts) (contact.applicationId === null ? loose : of(contact.applicationId).contacts).push(contact);
    return { byApplication, loose };
}
