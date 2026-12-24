'use server'

import type { z } from "zod"
import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { findApplicationPeople, type PeopleData } from "@/lib/applications/interviewQuery"
import { isInterviewOutcome, type InterviewOutcome } from "@/lib/applications/interviewKinds"
import {
  deleteContact,
  deleteInterview,
  reassignContact,
  saveContact,
  saveInterview,
  saveInterviewOutcome,
  updateContact,
  updateInterview,
  type SavedContact,
  type SavedInterview,
} from "@/lib/applications/interviewRecord"
import { needsRefresh } from "@/lib/applications/transitions"
import { contactSchema, firstIssueMessage, interviewSchema, isRecordId, type ActionResult } from "@/lib/validation"

/** Lo que manda el formulario: la fecha viaja como instante, en texto ISO. */
export type InterviewForm = z.input<typeof interviewSchema>
export type ContactForm = z.input<typeof contactSchema>

async function findProfileId(): Promise<string | null> {
  const session = await auth()
  if (!session?.user?.id) return null
  const profile = await prisma.profile.findUnique({ where: { userId: session.user.id }, select: { id: true } })
  return profile?.id ?? null
}

async function requireProfileId(): Promise<string> {
  const profileId = await findProfileId()
  if (!profileId) throw new Error("Unauthorized")
  return profileId
}

const invalid = (message: string) => ({ ok: false, code: "INVALID_INPUT", message }) as const

/** Vuelve a pedir la cola si cambió algo, o si lo que el usuario veía ya no estaba. */
function refreshQueue<T>(result: ActionResult<T>): ActionResult<T> {
  if (needsRefresh(result)) revalidatePath("/user/queue")
  return result
}

/** Las entrevistas y los contactos de esas postulaciones, y los contactos que quedaron sin postulación. */
export async function getApplicationPeople(applicationIds: string[]): Promise<PeopleData> {
  const profileId = await findProfileId()
  if (!profileId || !Array.isArray(applicationIds) || !applicationIds.every(isRecordId)) return { byApplication: {}, loose: [] }
  return findApplicationPeople(profileId, applicationIds)
}

/** Carga una entrevista que el usuario confirmó. Si hacía falta, la postulación pasa a "Entrevista". */
export async function addInterview(applicationId: string, form: InterviewForm): Promise<ActionResult<SavedInterview>> {
  const profileId = await requireProfileId()
  if (!isRecordId(applicationId)) return invalid("La postulación no es válida.")
  const parsed = interviewSchema.safeParse(form)
  if (!parsed.success) return invalid(firstIssueMessage(parsed.error))

  const result = refreshQueue(await saveInterview(profileId, applicationId, parsed.data))
  if (needsRefresh(result)) revalidatePath("/user/dashboard")
  return result
}

export async function editInterview(id: string, form: InterviewForm): Promise<ActionResult> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return invalid("La entrevista no es válida.")
  const parsed = interviewSchema.safeParse(form)
  if (!parsed.success) return invalid(firstIssueMessage(parsed.error))
  return refreshQueue(await updateInterview(profileId, id, parsed.data))
}

/** Anota cómo salió la entrevista, o lo borra con null. No cambia el estado de la postulación. */
export async function setInterviewOutcome(id: string, outcome: InterviewOutcome | null): Promise<ActionResult> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return invalid("La entrevista no es válida.")
  if (outcome !== null && !isInterviewOutcome(outcome)) return invalid("Ese resultado no es válido.")
  return refreshQueue(await saveInterviewOutcome(profileId, id, outcome))
}

/** Borra una entrevista. El estado de la postulación no cambia. */
export async function removeInterview(id: string): Promise<ActionResult> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return invalid("La entrevista no es válida.")
  return refreshQueue(await deleteInterview(profileId, id))
}

/**
 * Guarda un contacto que escribió el usuario. Si ese mail ya está en la misma empresa no lo guarda y dice cuál es
 * (`repeated`), para que elija usar ese; con `allowRepeated` lo guarda igual.
 */
export async function addContact(applicationId: string, form: ContactForm, allowRepeated = false): Promise<ActionResult<SavedContact>> {
  const profileId = await requireProfileId()
  if (!isRecordId(applicationId)) return invalid("La postulación no es válida.")
  const parsed = contactSchema.safeParse(form)
  if (!parsed.success) return invalid(firstIssueMessage(parsed.error))
  return refreshQueue(await saveContact(profileId, applicationId, parsed.data, allowRepeated === true))
}

export async function editContact(id: string, form: ContactForm, allowRepeated = false): Promise<ActionResult<SavedContact>> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return invalid("El contacto no es válido.")
  const parsed = contactSchema.safeParse(form)
  if (!parsed.success) return invalid(firstIssueMessage(parsed.error))
  return refreshQueue(await updateContact(profileId, id, parsed.data, allowRepeated === true))
}

/** Usa en esta postulación un contacto que ya estaba cargado: deja de figurar en la otra. */
export async function moveContact(id: string, applicationId: string): Promise<ActionResult> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return invalid("El contacto no es válido.")
  if (!isRecordId(applicationId)) return invalid("La postulación no es válida.")
  return refreshQueue(await reassignContact(profileId, id, applicationId))
}

export async function removeContact(id: string): Promise<ActionResult> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return invalid("El contacto no es válido.")
  return refreshQueue(await deleteContact(profileId, id))
}
