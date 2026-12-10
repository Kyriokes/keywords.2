'use server'

import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import {
  confirmSuggestedPreference,
  deletePreference,
  dismissSuggestedPreference,
  savePreference,
  type PreferenceRow
} from "@/lib/preferences/preferences"
import { firstIssueMessage, preferenceSchema, type ActionResult } from "@/lib/validation"

async function requireProfileId(): Promise<string> {
  const session = await auth()
  if (!session?.user?.id) throw new Error("Unauthorized")
  const profile = await prisma.profile.findUnique({
    where: { userId: session.user.id },
    select: { id: true }
  })
  if (!profile) throw new Error("Profile not found")
  return profile.id
}

/** Guarda una preferencia cargada a mano desde el panel de la cola. */
export async function addPreference(kind: string, value: string): Promise<ActionResult<PreferenceRow>> {
  const profileId = await requireProfileId()
  const parsed = preferenceSchema.safeParse({ kind, value })
  if (!parsed.success) return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }

  const result = await savePreference(profileId, { ...parsed.data, origin: "USER" })
  if (!result.ok) return result
  if (!result.data.created) return { ok: false, code: "DUPLICATE", message: "Esa preferencia ya estaba guardada." }

  revalidatePath("/user/queue")
  return {
    ok: true,
    data: { id: result.data.id, kind: parsed.data.kind, value: result.data.value, origin: "USER", note: null, createdAt: new Date().toISOString() }
  }
}

/** Un id que manda el navegador: un texto corto. Cualquier otra cosa no llega a la consulta. */
const MAX_ID_LENGTH = 100
const isPreferenceId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= MAX_ID_LENGTH

/** Borra una preferencia, por ejemplo algo que KeyWords aprendió y el usuario no quería. */
export async function removePreference(id: string): Promise<ActionResult> {
  const profileId = await requireProfileId()
  // Sin un id de texto el borrado quedaría filtrado solo por perfil y se llevaría todas
  if (!isPreferenceId(id)) return { ok: false, code: "INVALID_INPUT", message: "La preferencia no es válida." }
  const deleted = await deletePreference(profileId, id)
  if (!deleted) return { ok: false, code: "NOT_FOUND", message: "Esa preferencia ya no existe." }
  revalidatePath("/user/queue")
  return { ok: true, data: undefined }
}

const invalidSuggestion = { ok: false, code: "INVALID_INPUT", message: "La sugerencia no es válida." } as const
const missingSuggestion = { ok: false, code: "NOT_FOUND", message: "Esa sugerencia ya no está pendiente." } as const

/**
 * Confirma una preferencia que sugirió el agente a partir de un descarte hecho desde el chat: desde ahí la
 * búsqueda la aplica. Solo toca sugerencias del perfil de la sesión.
 */
export async function confirmPreferenceSuggestion(id: string): Promise<ActionResult> {
  const profileId = await requireProfileId()
  if (!isPreferenceId(id)) return invalidSuggestion
  if (!(await confirmSuggestedPreference(profileId, id))) return missingSuggestion
  revalidatePath("/user/queue")
  return { ok: true, data: undefined }
}

/** Descarta una sugerencia del agente: se borra sin haber cambiado nunca la búsqueda. */
export async function dismissPreferenceSuggestion(id: string): Promise<ActionResult> {
  const profileId = await requireProfileId()
  if (!isPreferenceId(id)) return invalidSuggestion
  if (!(await dismissSuggestedPreference(profileId, id))) return missingSuggestion
  revalidatePath("/user/queue")
  return { ok: true, data: undefined }
}
