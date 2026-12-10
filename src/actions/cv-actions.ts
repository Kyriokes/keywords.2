'use server'

import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { withProfileLock } from "@/lib/profileLock"
import { LIMITS, cvFileSchema, uploadCvSchema, firstIssueMessage, isRecordId, type ActionResult } from "@/lib/validation"
import { detectKeywords, keywordName, lookupTerms } from "@/lib/keywords/dictionary"

// Las keywords de un CV salen siempre del diccionario. Si el CV llega sin texto (por ejemplo,
// importado desde un Excel viejo) se usan las palabras recibidas que el diccionario reconozca.
async function cvKeywordIds(text: string, fallbackKeywords: string[]): Promise<string[]> {
  if (text.trim()) {
    return (await detectKeywords(text)).map((k) => k.id)
  }
  const known = await lookupTerms(fallbackKeywords)
  return Array.from(new Set(
    Array.from(known.values()).filter((k) => k.verified && !k.blocked).map((k) => k.id)
  ))
}

export async function uploadCV(data: { name: string; text: string; keywords: string[] }): Promise<ActionResult> {
  const session = await auth()
  if (!session?.user?.id) throw new Error("Unauthorized")

  const parsed = uploadCvSchema.safeParse(data)
  if (!parsed.success) {
    return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }
  }
  const input = parsed.data

  const profile = await prisma.profile.findUnique({
    where: { userId: session.user.id }
  })

  if (!profile) throw new Error("Profile not found")

  const profileId = profile.id
  const limitReached: ActionResult = {
    ok: false,
    code: "LIMIT_REACHED",
    message: `Alcanzaste el máximo de ${LIMITS.cvsPerProfile} CVs. Eliminá alguno para subir otro.`
  }

  // Chequeo rápido sin candado, para no detectar keywords de un CV que no va a entrar
  if (await prisma.cV.count({ where: { profileId } }) >= LIMITS.cvsPerProfile) return limitReached

  // La detección va afuera del candado: recorre el diccionario y puede tardar
  const keywordIds = (await cvKeywordIds(input.text, input.keywords)).slice(0, LIMITS.cvKeywords)

  // Contar y crear con el candado del perfil: dos subidas simultáneas no pasan el tope
  // ni dejan dos CVs principales
  const created = await withProfileLock(profileId, async (tx) => {
    const count = await tx.cV.count({
      where: { profileId }
    })
    if (count >= LIMITS.cvsPerProfile) return false

    await tx.cV.create({
      data: {
        name: input.name,
        text: input.text,
        // Check if it's the first CV to make it primary automatically
        isPrimary: count === 0,
        profileId,
        keywords: {
          create: keywordIds.map(keywordId => ({ keywordId }))
        }
      }
    })
    return true
  })
  if (!created) return limitReached

  revalidatePath('/user/profile')
  return { ok: true, data: undefined }
}

export async function getCVs() {
  const session = await auth()
  if (!session?.user?.id) return []

  const profile = await prisma.profile.findUnique({
    where: { userId: session.user.id },
    include: {
      cvs: {
        orderBy: { uploadDate: 'desc' },
        include: {
            keywords: {
                include: {
                    keyword: true
                }
            }
        }
      }
    }
  })

  if (!profile) return []

  return profile.cvs.map((cv) => ({
    id: cv.id,
    name: cv.name,
    text: cv.text,
    uploadDate: cv.uploadDate.getTime(),
    isPrimary: cv.isPrimary,
    language: cv.language,
    fileUrl: cv.fileUrl,
    filePath: cv.filePath,
    keywords: cv.keywords.filter((k) => !k.keyword.isBlocked).map((k) => keywordName(k.keyword))
  }))
}

export async function deleteCV(cvId: string) {
  const session = await auth()
  if (!session?.user?.id) throw new Error("Unauthorized")
  if (!isRecordId(cvId)) throw new Error("Invalid input")

  const profile = await prisma.profile.findUnique({
    where: { userId: session.user.id }
  })

  if (!profile) throw new Error("Profile not found")

  const profileId = profile.id
  // Con el candado del perfil: borrar y elegir el nuevo activo no se cruza con otra subida, borrado o elección
  await withProfileLock(profileId, async (tx) => {
    const cv = await tx.cV.findFirst({ where: { id: cvId, profileId }, select: { isPrimary: true } })
    if (!cv) throw new Error("CV not found or unauthorized")

    await tx.cV.deleteMany({ where: { id: cvId, profileId } })

    // If deleted CV was primary, try to assign a new one
    if (cv.isPrimary) {
      const nextCv = await tx.cV.findFirst({
        where: { profileId },
        orderBy: { uploadDate: 'desc' },
        select: { id: true }
      })
      if (nextCv) await tx.cV.updateMany({ where: { id: nextCv.id, profileId }, data: { isPrimary: true } })
    }
  })

  revalidatePath('/user/profile')
  return { success: true }
}

export async function setPrimaryCV(cvId: string) {
  const session = await auth()
  if (!session?.user?.id) throw new Error("Unauthorized")
  if (!isRecordId(cvId)) throw new Error("Invalid input")

  const profile = await prisma.profile.findUnique({
    where: { userId: session.user.id }
  })

  if (!profile) throw new Error("Profile not found")

  const profileId = profile.id
  // Con el candado del perfil: dos elecciones simultáneas no dejan dos CV activos
  await withProfileLock(profileId, async (tx) => {
    // Primero el elegido, filtrado por perfil: un id ajeno o ya borrado no cambia nada
    const { count } = await tx.cV.updateMany({ where: { id: cvId, profileId }, data: { isPrimary: true } })
    if (count === 0) throw new Error("CV not found or unauthorized")
    // Todos los demás, no solo el que figuraba como activo: si habían quedado dos, acá se corrige
    await tx.cV.updateMany({ where: { profileId, id: { not: cvId } }, data: { isPrimary: false } })
  })

  revalidatePath('/user/profile')
  return { success: true }
}

/** Guarda el archivo de un CV para postular: idioma, link público al PDF y ruta en la PC. */
export async function updateCvFile(
  cvId: string,
  data: { language: string | null; fileUrl: string; filePath: string }
): Promise<ActionResult> {
  const session = await auth()
  if (!session?.user?.id) throw new Error("Unauthorized")

  // Sin un id de texto el filtro quedaría solo por perfil y cambiaría el archivo de todos los CV
  if (!isRecordId(cvId)) return { ok: false, code: "INVALID_INPUT", message: "El CV no es válido." }
  const parsed = cvFileSchema.safeParse(data)
  if (!parsed.success) return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }

  const profile = await prisma.profile.findUnique({ where: { userId: session.user.id }, select: { id: true } })
  if (!profile) throw new Error("Profile not found")

  const { count } = await prisma.cV.updateMany({ where: { id: cvId, profileId: profile.id }, data: parsed.data })
  if (count === 0) return { ok: false, code: "NOT_FOUND", message: "El CV ya no existe." }

  revalidatePath('/user/profile')
  return { ok: true, data: undefined }
}
