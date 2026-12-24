'use server'

import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { parseBulkApprovalIds } from "@/lib/applications/bulkSelection"
import { writeFollowUpDraft, type WrittenFollowUp } from "@/lib/applications/followUpMessage"
import { findFollowUps, findReplyCandidates, hasReplyCandidates, type FollowUpItem, type ReplyCandidate } from "@/lib/applications/followUpQuery"
import { closeStaleApplications, saveFollowUp, type CloseResult } from "@/lib/applications/followUpRecord"
import { isRecordedReply, type RecordedReply } from "@/lib/applications/replyOutcome"
import { saveReply, undoSavedReply, type SavedReply } from "@/lib/applications/replyRecord"
import { needsRefresh } from "@/lib/applications/transitions"
import { firstIssueMessage, followUpNoteSchema, isRecordId, type ActionResult } from "@/lib/validation"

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

/** Las postulaciones enviadas del usuario que siguen abiertas, con cuándo conviene escribirle a la empresa. */
export async function getFollowUps(): Promise<FollowUpItem[]> {
  const profileId = await findProfileId()
  return profileId ? findFollowUps(profileId, new Date()) : []
}

/**
 * Prepara con la IA el mensaje que toca mandar ahora. No guarda ni envía nada: el usuario lo edita, lo copia y lo
 * manda por su cuenta. `timeZone` es la del navegador, para decir bien el día en que se postuló.
 */
export async function draftFollowUp(id: string, timeZone?: string): Promise<ActionResult<WrittenFollowUp>> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return { ok: false, code: "INVALID_INPUT", message: "La postulación no es válida." }

  const result = await writeFollowUpDraft(profileId, id, timeZone)
  // Un borrador nuevo no cambia ninguna lista; un rechazo porque la postulación ya no estaba igual, sí
  if (!result.ok && needsRefresh(result)) revalidatePath("/user/queue")
  return result
}

/** El usuario ya le escribió a la empresa: queda anotado, con una nota opcional. No cambia el estado. */
export async function recordFollowUp(id: string, note?: string): Promise<ActionResult> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return { ok: false, code: "INVALID_INPUT", message: "La postulación no es válida." }
  const parsed = followUpNoteSchema.safeParse(note)
  if (!parsed.success) return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }

  const result = await saveFollowUp(profileId, id, parsed.data)
  if (needsRefresh(result)) revalidatePath("/user/queue")
  return result
}

/** Si el usuario tiene alguna postulación que pueda recibir una respuesta. */
export async function canPasteReply(): Promise<boolean> {
  const profileId = await findProfileId()
  return profileId ? hasReplyCandidates(profileId) : false
}

/**
 * Las postulaciones a las que puede corresponder un mail de la empresa. El mail no viaja: se reconoce en el navegador
 * contra esta lista (`classifyReply` y `matchReply`).
 */
export async function getReplyCandidates(): Promise<ReplyCandidate[]> {
  return findReplyCandidates(await requireProfileId())
}

/**
 * Guarda la respuesta que el usuario confirmó y, si corresponde, cambia el estado. `note` es el resumen que vio y pudo
 * editar, nunca el mail entero.
 */
export async function recordReply(id: string, reply: RecordedReply, note?: string): Promise<ActionResult<SavedReply>> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return { ok: false, code: "INVALID_INPUT", message: "La postulación no es válida." }
  if (!isRecordedReply(reply)) return { ok: false, code: "INVALID_INPUT", message: "Ese tipo de respuesta no se guarda." }
  const parsed = followUpNoteSchema.safeParse(note)
  if (!parsed.success) return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }

  const result = await saveReply(profileId, id, reply, parsed.data)
  if (needsRefresh(result)) {
    revalidatePath("/user/queue")
    revalidatePath("/user/dashboard")
  }
  return result
}

/** Deshace una respuesta recién anotada: `replyId` es la que devolvió `recordReply`. */
export async function undoReply(id: string, replyId: string): Promise<ActionResult> {
  const profileId = await requireProfileId()
  if (!isRecordId(id) || !isRecordId(replyId)) return { ok: false, code: "INVALID_INPUT", message: "La respuesta no es válida." }

  const result = await undoSavedReply(profileId, id, replyId)
  if (needsRefresh(result)) {
    revalidatePath("/user/queue")
    revalidatePath("/user/dashboard")
  }
  return result
}

/**
 * Da por cerradas ("Sin respuesta") las que el usuario tildó. Solo cierra las enviadas con más de 60 días sin
 * movimiento; `closed` es cuántas se cerraron de verdad, y las demás quedan como estaban. Con `interrupted`, algo
 * falló a mitad de camino y el resto no se llegó a mirar.
 */
export async function closeWithoutReply(ids: string[]): Promise<ActionResult<CloseResult>> {
  const profileId = await requireProfileId()
  const selected = parseBulkApprovalIds(ids)
  if (!selected) return { ok: false, code: "INVALID_INPUT", message: "La lista de postulaciones para cerrar no es válida." }

  const result = await closeStaleApplications(profileId, selected)
  revalidatePath("/user/queue")
  revalidatePath("/user/dashboard")
  return { ok: true, data: result }
}
