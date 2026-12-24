'use server'

import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import type { Prisma } from "@prisma/client"
import { providerManager } from "@/lib/ia/providerManager"
import { deleteOrphanKeywords, keywordName } from "@/lib/keywords/dictionary"
import { isRateLimitedShared } from "@/lib/rateLimit"
import { changeApplicationStatus } from "@/lib/applications/changeStatus"
import { createApplicationFromWeb } from "@/lib/applications/create"
import { parseDescriptionIds } from "@/lib/applications/descriptions"
import { needsRefresh } from "@/lib/applications/transitions"
import { rememberDeletedApplications } from "@/lib/ingest/remember"
import { LIMITS, type ActionResult, type ApplicationStatusValue } from "@/lib/validation"

// Restaurar un respaldo crea las postulaciones de a una y seguidas: el tope deja pasar eso,
// pero frena a quien dispara pedidos en paralelo para llenar la base o el diccionario
const CREATE_MAX_PER_MINUTE = 600

export interface CreateApplicationData {
  jobTitle: string
  jobDescription: string
  link?: string
  detectedWords: string[]
  positionTitle?: string
  provider?: string
  /** El usuario ya revisó `detectedWords`: se guarda esa lista tal cual, sin sumarle nada. */
  reviewed?: boolean
  /** Fecha (AAAA-MM-DD) y estado originales, cuando la postulación viene de un respaldo. */
  date?: string
  status?: string
  company?: string
  applyUrl?: string
}

// Lo que muestra el panel: todo menos la descripción, que puede pesar decenas de KB por oferta
// y con cientos de ofertas hacía lenta cada visita. Se pide aparte al abrir el detalle.
const listSelect = {
  id: true,
  date: true,
  jobTitle: true,
  link: true,
  status: true,
  provider: true,
  company: true,
  applyUrl: true,
  applyMode: true,
  source: true,
  score: true,
  notes: true,
  skipReason: true,
  skipDetail: true,
  seniority: true,
  originalPositionTitle: true,
  keywords: { select: { keyword: { select: { isBlocked: true, displayName: true, canonicalText: true } } } },
  position: { select: { title: true } },
  canonicalPosition: { select: { name: true } },
} satisfies Prisma.JobApplicationSelect

type ListedApplication = Prisma.JobApplicationGetPayload<{ select: typeof listSelect }>

async function requireProfileId(): Promise<string> {
  const session = await auth()
  if (!session?.user?.id) throw new Error("Unauthorized")
  const profile = await prisma.profile.findUnique({ where: { userId: session.user.id }, select: { id: true } })
  if (!profile) throw new Error("Profile not found")
  return profile.id
}

// Formato que espera el store del cliente
function toStoreApplication(app: ListedApplication & { jobDescription?: string }) {
  return {
    id: app.id,
    date: app.date.toISOString().split("T")[0],
    jobTitle: app.jobTitle,
    jobDescription: app.jobDescription,
    link: app.link || undefined,
    detectedWords: app.keywords.filter((k) => !k.keyword.isBlocked).map((k) => keywordName(k.keyword)),
    positionId: app.position?.title || app.originalPositionTitle || undefined,
    // Rol estandarizado y nivel, deducidos del título
    role: app.canonicalPosition?.name || undefined,
    seniority: app.seniority || undefined,
    provider: app.provider || undefined,
    status: app.status || "APPLIED",
    company: app.company || undefined,
    applyUrl: app.applyUrl || undefined,
    applyMode: app.applyMode || undefined,
    source: app.source || undefined,
    score: app.score ?? undefined,
    notes: app.notes || undefined,
    skipReason: app.skipReason || undefined,
    skipDetail: app.skipDetail || undefined
  }
}

export async function createApplication(
  data: CreateApplicationData
): Promise<ActionResult<ReturnType<typeof toStoreApplication>>> {
  const session = await auth()
  if (!session?.user?.id) throw new Error("Unauthorized")

  const profile = await prisma.profile.findUnique({
    where: { userId: session.user.id }
  })

  if (!profile) throw new Error("Profile not found")

  if (await isRateLimitedShared(`create-application:${profile.id}`, CREATE_MAX_PER_MINUTE, 60_000)) {
    return { ok: false, code: "RATE_LIMITED", message: "Demasiadas postulaciones seguidas. Esperá un minuto y probá de nuevo." }
  }

  // Solo se toman los campos del usuario: el match, quién envía el formulario y quién aprobó los decide el servidor
  const result = await createApplicationFromWeb(profile.id, data)
  if (!result.ok) return result
  const { application, provider } = result.data

  // Log acceptance if provider was used
  if (provider) {
    // Fire and forget
    providerManager.recordFeedback(profile.id, provider, 'accepted').catch(console.error)
  }

  revalidatePath('/user/dashboard')

  return { ok: true, data: toStoreApplication(application) }
}

export async function getApplications() {
    const session = await auth()
    if (!session?.user?.id) return []

    const profile = await prisma.profile.findUnique({
      where: { userId: session.user.id },
      select: {
        applications: {
            orderBy: { date: 'desc' },
            // El tope de postulaciones por perfil, puesto también en la lectura
            take: LIMITS.applicationsPerProfile,
            select: listSelect
        }
      }
    })

    if (!profile) return []

    return profile.applications.map((app) => toStoreApplication(app))
}

/** Descripción de una postulación del usuario, para el detalle del panel; null si no es suya o no existe. */
export async function getApplicationDescription(id: string): Promise<string | null> {
  const profileId = await requireProfileId()
  if (typeof id !== "string" || !id) return null
  const app = await prisma.jobApplication.findFirst({ where: { id, profileId }, select: { jobDescription: true } })
  return app?.jobDescription ?? null
}

/**
 * Descripciones de un lote de postulaciones del usuario, por id: para exportar el Excel. El navegador las pide
 * de a lotes (src/lib/applications/descriptions.ts); todo el historial en una sola respuesta pesaba varios MB.
 */
export async function getApplicationDescriptions(ids: string[]): Promise<Record<string, string>> {
  const profileId = await requireProfileId()
  const batch = parseDescriptionIds(ids)
  if (!batch) throw new Error("Invalid input")
  if (batch.length === 0) return {}
  const apps = await prisma.jobApplication.findMany({
    where: { profileId, id: { in: batch } },
    select: { id: true, jobDescription: true }
  })
  return Object.fromEntries(apps.map((app) => [app.id, app.jobDescription]))
}

export async function deleteApplication(id: string) {
    const session = await auth()
    if (!session?.user?.id) throw new Error("Unauthorized")

    const profile = await prisma.profile.findUnique({
      where: { userId: session.user.id }
    })

    if (!profile) throw new Error("Profile not found")

    // Verify ownership
    const app = await prisma.jobApplication.findUnique({
        where: { id }
    })

    if (!app || app.profileId !== profile.id) {
        throw new Error("Unauthorized")
    }

    // Lo que la búsqueda ya anotó de esta oferta queda como "ya estaba en tu cuenta": borrada, no vuelve a la cola
    await rememberDeletedApplications(profile.id, [app])
    await prisma.jobApplication.delete({
        where: { id }
    })
    // Los términos sin verificar que solo usaba esta postulación no quedan en el diccionario global
    await deleteOrphanKeywords(profile.id)

    revalidatePath('/user/dashboard')
    return { success: true }
}

export async function clearApplications() {
    const session = await auth()
    if (!session?.user?.id) throw new Error("Unauthorized")

    const profile = await prisma.profile.findUnique({
      where: { userId: session.user.id }
    })

    if (!profile) throw new Error("Profile not found")

    await rememberDeletedApplications(profile.id)
    await prisma.jobApplication.deleteMany({
        where: { profileId: profile.id }
    })
    await deleteOrphanKeywords(profile.id)

    revalidatePath('/user/dashboard')
    return { success: true }
}

/**
 * Cambia el estado de una postulación del usuario. Qué transiciones se permiten y qué más se escribe con cada
 * una (fecha de envío, motivo del descarte, quién aprobó) está en src/lib/applications/transitions.ts.
 * Un cambio no permitido vuelve como error con su mensaje, sin escribir nada.
 */
export async function updateApplicationStatus(
    id: string,
    status: string
): Promise<ActionResult<{ id: string; status: ApplicationStatusValue }>> {
    const profileId = await requireProfileId()

    const result = await changeApplicationStatus(profileId, id, status)
    if (needsRefresh(result)) {
      revalidatePath('/user/dashboard')
      revalidatePath('/user/queue')
    }
    return result
}
