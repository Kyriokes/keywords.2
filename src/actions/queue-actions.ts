'use server'

import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { approveReadyByScore } from "@/lib/applications/bulkApprove"
import { QUEUE_PAGE_SIZE, parseBulkApprovalIds } from "@/lib/applications/bulkSelection"
import {
  generateCoverLetterForApplication,
  reviewCoverLetterForApplication,
  saveCoverLetterForApplication
} from "@/lib/applications/coverLetter"
import { skipApplications, type Learned } from "@/lib/applications/skip"
import { SENT_STATUSES } from "@/lib/applications/transitions"
import { offerWarnings, type GuardKind } from "@/lib/ingest/postingGuard"
import { isRateLimitedShared } from "@/lib/rateLimit"
import type { SkipReason } from "@/lib/applications/skipReasons"
import { isRecordId, skipReasonSchema, type ActionResult } from "@/lib/validation"

/** Estados que se ven en la cola de postulaciones asistidas. */
const QUEUE_STATUSES = ["READY", "APPROVED", "NEEDS_USER"] as const

const MAX_ITEMS = QUEUE_PAGE_SIZE

// Guardados de carta por perfil y por minuto. Muy por encima de lo que hace una persona editando: frena a un
// script que reescribe cartas sin parar (cada guardado es una escritura de hasta decenas de KB)
const LETTER_SAVES_PER_MINUTE = 60
// Revisiones de carta por perfil y por minuto: la tarjeta pide una al abrir la carta y otra después de guardarla
const LETTER_REVIEWS_PER_MINUTE = 60

export interface QueueItem {
  id: string
  date: string
  jobTitle: string
  company: string | null
  link: string | null
  applyUrl: string | null
  applyMode: string | null
  score: number | null
  status: string
  /** Quién la aprobó (USER, AGENT o AUTO), si está aprobada y quedó anotado. */
  approvedBy: string | null
  notes: string | null
  /** Qué se encontró en el aviso (offerWarnings), sin el pedazo. Vacío en las enviadas. */
  postingWarnings: GuardKind[]
  appliedAt: string | null
  coverLetter: string | null
  cvVariantName: string | null
  answers: { question: string; answer: string }[]
}

export interface QueueData {
  pending: QueueItem[]
  /** Postulaciones enviadas, por Claude o marcadas por el usuario (tienen fecha de envío o respuestas registradas). */
  submitted: QueueItem[]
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

/**
 * Aprueba de una vez las ofertas por aprobar con match igual o mayor a `minScore`, solo entre las que el
 * usuario vio en la cola (`ids`): nunca aprueba una oferta que no estaba en pantalla. `approved` es la cantidad
 * que de verdad se aprobó. La carta de cada una se genera recién cuando el formulario la pide (o a mano desde
 * la tarjeta).
 */
export async function approveQueueByScore(minScore: number, ids: string[]): Promise<ActionResult<{ approved: number }>> {
  const profileId = await requireProfileId()
  if (!Number.isInteger(minScore) || minScore < 0 || minScore > 100) {
    return { ok: false, code: "INVALID_INPUT", message: "El match tiene que ser un número entre 0 y 100." }
  }
  const seen = parseBulkApprovalIds(ids)
  if (!seen) return { ok: false, code: "INVALID_INPUT", message: "La lista de ofertas para aprobar no es válida." }

  const approved = await approveReadyByScore(profileId, minScore, seen)
  revalidatePath("/user/queue")
  return { ok: true, data: { approved } }
}

/**
 * Descarta una oferta de la cola guardando por qué. Un descarte por tecnología o por empresa queda
 * como preferencia y la búsqueda deja de traer esas ofertas; `learned` dice qué se aprendió.
 */
export async function skipApplication(
  id: string,
  reason?: SkipReason,
  detail?: string
): Promise<ActionResult<{ learned: Learned[] }>> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return { ok: false, code: "INVALID_INPUT", message: "La oferta no es válida." }
  const parsed = skipReasonSchema.safeParse({ reason, detail })
  if (!parsed.success) return { ok: false, code: "INVALID_INPUT", message: "El motivo del descarte no es válido." }

  const result = await skipApplications(profileId, [{ id, ...parsed.data }], QUEUE_STATUSES)
  if (result.skipped.length === 0) return { ok: false, code: "NOT_FOUND", message: "La oferta ya no está en la cola." }
  revalidatePath("/user/queue")
  revalidatePath("/user/dashboard")
  return { ok: true, data: { learned: result.learned } }
}

/**
 * Genera (o regenera) con la IA el borrador de la carta de una oferta de la cola; la de una enviada no se toca.
 * `warnings` es lo que la revisión encontró en la carta y el usuario tiene que mirar antes de enviarla.
 */
export async function generateApplicationCoverLetter(id: string): Promise<ActionResult<{ text: string; warnings: string[] }>> {
  const profileId = await requireProfileId()
  const result = await generateCoverLetterForApplication(profileId, id, { overwrite: true })
  if (result.ok) revalidatePath("/user/queue")
  return result
}

/** Guarda la carta editada por el usuario; es la que Claude va a usar al postular. La de una enviada no se toca. */
export async function saveApplicationCoverLetter(id: string, text: string): Promise<ActionResult> {
  const profileId = await requireProfileId()
  if (await isRateLimitedShared(`save-cover-letter:${profileId}`, LETTER_SAVES_PER_MINUTE, 60_000)) {
    return { ok: false, code: "RATE_LIMITED", message: "Guardaste la carta muchas veces seguidas. Esperá un minuto y probá de nuevo." }
  }
  const result = await saveCoverLetterForApplication(profileId, id, text)
  if (result.ok) revalidatePath("/user/queue")
  return result
}

/**
 * Lo que la revisión automática encuentra en la carta guardada de una oferta: que no está en el idioma de la
 * oferta, que nombra tecnologías que el CV no respalda o que trae links o contactos ajenos. Se calcula al
 * pedirla (no viaja con la cola), así también vale para la carta que el usuario editó.
 */
export async function reviewApplicationCoverLetter(id: string): Promise<ActionResult<{ warnings: string[] }>> {
  const profileId = await requireProfileId()
  if (!isRecordId(id)) return { ok: false, code: "INVALID_INPUT", message: "La oferta no es válida." }
  if (await isRateLimitedShared(`review-cover-letter:${profileId}`, LETTER_REVIEWS_PER_MINUTE, 60_000)) {
    return { ok: false, code: "RATE_LIMITED", message: "Pediste muchas revisiones seguidas. Esperá un minuto y probá de nuevo." }
  }
  return reviewCoverLetterForApplication(profileId, id)
}

export async function getQueue(): Promise<QueueData> {
  const session = await auth()
  if (!session?.user?.id) return { pending: [], submitted: [] }

  const profile = await prisma.profile.findUnique({
    where: { userId: session.user.id },
    select: { id: true }
  })
  if (!profile) return { pending: [], submitted: [] }

  const select = {
    id: true,
    date: true,
    jobTitle: true,
    company: true,
    link: true,
    applyUrl: true,
    applyMode: true,
    score: true,
    status: true,
    approvedBy: true,
    notes: true,
    appliedAt: true,
    coverLetter: { select: { text: true } },
    cvVariant: { select: { name: true } },
    answers: { select: { question: true, answer: true }, orderBy: { createdAt: "asc" as const } }
  }

  const [pending, submitted] = await Promise.all([
    prisma.jobApplication.findMany({
      where: { profileId: profile.id, status: { in: [...QUEUE_STATUSES] } },
      orderBy: [{ score: { sort: "desc", nulls: "last" } }, { date: "desc" }],
      take: MAX_ITEMS,
      // La descripción se lee solo para revisarla: no viaja a la pantalla
      select: { ...select, jobDescription: true }
    }),
    prisma.jobApplication.findMany({
      // Por el estado también: una de antes de que se guardara la fecha de envío puede no tenerla
      where: { profileId: profile.id, OR: [{ appliedAt: { not: null } }, { status: { in: [...SENT_STATUSES] } }, { answers: { some: {} } }] },
      orderBy: [{ appliedAt: { sort: "desc", nulls: "last" } }, { date: "desc" }],
      take: MAX_ITEMS,
      select
    })
  ])

  const toItem = (app: (typeof submitted)[number], warnings: GuardKind[] = []): QueueItem => ({
    id: app.id,
    date: app.date.toISOString().split("T")[0],
    jobTitle: app.jobTitle,
    company: app.company,
    link: app.link,
    applyUrl: app.applyUrl,
    applyMode: app.applyMode,
    score: app.score,
    status: app.status,
    approvedBy: app.approvedBy,
    notes: app.notes,
    postingWarnings: warnings,
    appliedAt: app.appliedAt?.toISOString() ?? null,
    coverLetter: app.coverLetter?.text ?? null,
    cvVariantName: app.cvVariant?.name ?? null,
    answers: app.answers
  })

  return {
    pending: pending.map((app) => toItem(app, Array.from(new Set(offerWarnings(app).map(({ kind }) => kind))))),
    submitted: submitted.map((app) => toItem(app))
  }
}
