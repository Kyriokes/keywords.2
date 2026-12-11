'use server'

import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { withProfileLock } from "@/lib/profileLock"
import {
  LIMITS,
  answerTemplateSchema,
  coverLetterTemplateSchema,
  firstIssueMessage,
  isRecordId,
  mediaAssetSchema,
  templateQuestionKey,
  type ActionResult,
  type TemplateOrigin
} from "@/lib/validation"

export interface AnswerTemplateItem {
  id: string
  question: string
  answer: string
  tags: string[]
  language: string | null
  /** VERBATIM se copia tal cual; ADAPT Claude la reescribe para cada oferta. */
  mode: string
  /** Quién la guardó: USER (vos, en la app) o AGENT (el agente, desde el chat). */
  origin: string
  /** Cuántas respuestas enviadas salieron de esta plantilla. */
  usedCount: number
}

export interface CoverLetterTemplateItem {
  id: string
  name: string
  text: string
}

export interface MediaAssetItem {
  id: string
  kind: string
  name: string
  url: string
}

export interface TemplatesData {
  answers: AnswerTemplateItem[]
  coverLetters: CoverLetterTemplateItem[]
  media: MediaAssetItem[]
}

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

const done = () => revalidatePath("/user/templates")

const invalidId = { ok: false, code: "INVALID_INPUT", message: "La plantilla no es válida." } as const

/** Para las acciones que no devuelven un resultado: sin un id válido no se llega a la consulta. */
function assertRecordId(id: unknown): asserts id is string {
  if (!isRecordId(id)) throw new Error("Invalid input")
}

/** Cuántas veces se usó cada plantilla en una postulación enviada. */
async function countUses(templateIds: string[]): Promise<Map<string, number>> {
  if (templateIds.length === 0) return new Map()
  const uses = await prisma.applicationAnswer.groupBy({
    by: ["templateId"],
    where: { templateId: { in: templateIds } },
    _count: { _all: true }
  })
  return new Map(uses.flatMap((use) => (use.templateId ? [[use.templateId, use._count._all] as const] : [])))
}

export async function getTemplates(): Promise<TemplatesData> {
  const profileId = await requireProfileId()
  const [answers, coverLetters, media] = await Promise.all([
    prisma.answerTemplate.findMany({
      where: { profileId },
      orderBy: { updatedAt: "desc" },
      select: { id: true, question: true, answer: true, tags: true, language: true, mode: true, origin: true }
    }),
    // Una carta sin postulación es una plantilla
    prisma.coverLetter.findMany({
      where: { profileId, applicationId: null },
      orderBy: { updatedAt: "desc" },
      select: { id: true, name: true, text: true }
    }),
    prisma.mediaAsset.findMany({
      where: { profileId },
      orderBy: { createdAt: "desc" },
      select: { id: true, kind: true, name: true, url: true }
    })
  ])
  const uses = await countUses(answers.map((answer) => answer.id))
  return {
    answers: answers.map((answer) => ({ ...answer, usedCount: uses.get(answer.id) ?? 0 })),
    coverLetters: coverLetters.map((letter) => ({ ...letter, name: letter.name ?? "Carta" })),
    media
  }
}

/** Lo que se crea o se edita en la app es del usuario, aunque lo hubiera guardado el agente. */
const USER_TEMPLATE_ORIGIN: TemplateOrigin = "USER"

const duplicateQuestion = {
  ok: false,
  code: "DUPLICATE",
  message: "Ya tenés una respuesta para esa pregunta. Editala en la lista en vez de cargarla otra vez."
} as const

/** Crea la plantilla, o la actualiza si viene `id`. Una pregunta no se carga dos veces. */
export async function saveAnswerTemplate(
  data: { id?: string; question: string; answer: string; tags?: string[]; language?: string; mode?: string }
): Promise<ActionResult<AnswerTemplateItem>> {
  const profileId = await requireProfileId()
  const parsed = answerTemplateSchema.safeParse(data)
  if (!parsed.success) return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }
  const input = parsed.data
  const select = { id: true, question: true, answer: true, tags: true, language: true, mode: true, origin: true }
  const questionKey = templateQuestionKey(input.question)

  if (data.id) {
    const id = data.id
    if (!isRecordId(id)) return invalidId
    // Con el candado del perfil: mirar si la pregunta está repetida y escribir no se pisa con otro guardado
    const outcome = await withProfileLock(profileId, async (tx) => {
      const templates = await tx.answerTemplate.findMany({ where: { profileId }, select: { id: true, question: true } })
      const current = templates.find((template) => template.id === id)
      if (!current) return "NOT_FOUND"
      // Solo si cambia la pregunta: las que ya estaban repetidas se pueden seguir editando
      const renamed = templateQuestionKey(current.question) !== questionKey
      if (renamed && templates.some((template) => template.id !== id && templateQuestionKey(template.question) === questionKey)) {
        return "DUPLICATE"
      }
      await tx.answerTemplate.updateMany({
        where: { id, profileId },
        data: {
          question: input.question,
          answer: input.answer,
          tags: input.tags,
          language: input.language ?? null,
          mode: input.mode,
          origin: USER_TEMPLATE_ORIGIN
        }
      })
      return "OK"
    })
    if (outcome === "NOT_FOUND") return { ok: false, code: "NOT_FOUND", message: "La plantilla ya no existe." }
    if (outcome === "DUPLICATE") return duplicateQuestion
    done()
    const [saved, uses] = await Promise.all([
      prisma.answerTemplate.findUniqueOrThrow({ where: { id }, select }),
      countUses([id])
    ])
    return { ok: true, data: { ...saved, usedCount: uses.get(id) ?? 0 } }
  }

  // Leer y crear con el candado del perfil: dos pedidos simultáneos no pasan el tope ni repiten la pregunta
  const created = await withProfileLock(profileId, async (tx) => {
    const templates = await tx.answerTemplate.findMany({ where: { profileId }, select: { id: true, question: true } })
    if (templates.some((template) => templateQuestionKey(template.question) === questionKey)) return "DUPLICATE"
    if (templates.length >= LIMITS.answerTemplates) return "LIMIT_REACHED"
    return tx.answerTemplate.create({
      data: {
        profileId,
        question: input.question,
        answer: input.answer,
        tags: input.tags,
        language: input.language,
        mode: input.mode,
        origin: USER_TEMPLATE_ORIGIN
      },
      select
    })
  })
  if (created === "DUPLICATE") return duplicateQuestion
  if (created === "LIMIT_REACHED") {
    return { ok: false, code: "LIMIT_REACHED", message: `Podés tener hasta ${LIMITS.answerTemplates} respuestas tipo.` }
  }
  done()
  return { ok: true, data: { ...created, usedCount: 0 } }
}

export async function deleteAnswerTemplate(id: string): Promise<void> {
  const profileId = await requireProfileId()
  assertRecordId(id)
  await prisma.answerTemplate.deleteMany({ where: { id, profileId } })
  done()
}

export async function saveCoverLetterTemplate(
  data: { id?: string; name: string; text: string }
): Promise<ActionResult<CoverLetterTemplateItem>> {
  const profileId = await requireProfileId()
  const parsed = coverLetterTemplateSchema.safeParse(data)
  if (!parsed.success) return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }
  const input = parsed.data

  if (data.id) {
    if (!isRecordId(data.id)) return invalidId
    // applicationId null: desde acá no se editan las cartas que ya se enviaron
    const updated = await prisma.coverLetter.updateMany({
      where: { id: data.id, profileId, applicationId: null },
      data: { name: input.name, text: input.text }
    })
    if (updated.count === 0) return { ok: false, code: "NOT_FOUND", message: "La carta ya no existe." }
    done()
    return { ok: true, data: { id: data.id, ...input } }
  }

  // Contar y crear con el candado del perfil: dos pedidos simultáneos no pasan el tope
  const created = await withProfileLock(profileId, async (tx) => {
    const total = await tx.coverLetter.count({ where: { profileId, applicationId: null } })
    if (total >= LIMITS.coverLetterTemplates) return null
    return tx.coverLetter.create({
      data: { profileId, name: input.name, text: input.text },
      select: { id: true }
    })
  })
  if (!created) {
    return { ok: false, code: "LIMIT_REACHED", message: `Podés tener hasta ${LIMITS.coverLetterTemplates} cartas modelo.` }
  }
  done()
  return { ok: true, data: { id: created.id, ...input } }
}

export async function deleteCoverLetterTemplate(id: string): Promise<void> {
  const profileId = await requireProfileId()
  assertRecordId(id)
  await prisma.coverLetter.deleteMany({ where: { id, profileId, applicationId: null } })
  done()
}

/** Guarda el link a un video de presentación (YouTube oculto, Drive, Loom...). */
export async function addVideoLink(data: { name: string; url: string }): Promise<ActionResult<MediaAssetItem>> {
  const profileId = await requireProfileId()
  const parsed = mediaAssetSchema.safeParse(data)
  if (!parsed.success) return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }

  // Contar y crear con el candado del perfil: dos pedidos simultáneos no pasan el tope
  const created = await withProfileLock(profileId, async (tx) => {
    const total = await tx.mediaAsset.count({ where: { profileId } })
    if (total >= LIMITS.mediaAssets) return null
    return tx.mediaAsset.create({
      data: { profileId, kind: "VIDEO", name: parsed.data.name, url: parsed.data.url },
      select: { id: true, kind: true, name: true, url: true }
    })
  })
  if (!created) {
    return { ok: false, code: "LIMIT_REACHED", message: `Podés guardar hasta ${LIMITS.mediaAssets} videos.` }
  }
  done()
  return { ok: true, data: created }
}

export async function deleteMediaAsset(id: string): Promise<void> {
  const profileId = await requireProfileId()
  assertRecordId(id)
  await prisma.mediaAsset.deleteMany({ where: { id, profileId } })
  done()
}
