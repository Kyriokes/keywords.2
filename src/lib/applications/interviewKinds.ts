// Los valores que se guardan de una entrevista y de un contacto. Aparte de interview.ts para que validation.ts los use
// sin importarse en círculo.

export const INTERVIEW_OUTCOMES = ["PASSED", "REJECTED", "PENDING"] as const;
export type InterviewOutcome = (typeof INTERVIEW_OUTCOMES)[number];

export function isInterviewOutcome(value: unknown): value is InterviewOutcome {
    return (INTERVIEW_OUTCOMES as readonly unknown[]).includes(value);
}

export const CONTACT_ROLES = ["RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "OTHER"] as const;
export type ContactRole = (typeof CONTACT_ROLES)[number];
