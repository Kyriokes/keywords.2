'use server'

import { z } from "zod"
import prisma from "@/lib/prisma"
import { isAdminSession } from "@/lib/auth-guards"
import { MAX_ALIAS_WORDS, aliasKey, tokenizeText } from "@/lib/keywords/core"
import { classifyTitle } from "@/lib/positions/classify"
import { getRoleCatalog, invalidateRoles } from "@/lib/positions/dictionary"
import { LIMITS, firstIssueMessage, type ActionResult } from "@/lib/validation"
import { SEED_SECTOR } from "../../prisma/dictionary/roles-data"

const QUEUE_SIZE = 50
// Títulos distintos que lee la cola, como máximo: lo que cargan los usuarios no agranda el trabajo de cada carga
const QUEUE_SCAN_TITLES = 5_000
// Lo que suma un mismo perfil, por título, al orden de la cola: repetir un título no lo pone primero
const QUEUE_WEIGHT_PER_PROFILE = 10
// Lote de lectura y tope de postulaciones revisadas por llamada: lo que falte lo pide la pantalla con el cursor
const RECLASSIFY_BATCH = 500
const RECLASSIFY_MAX_PER_CALL = 5_000

export interface PendingTitleGroup {
  /** El título sin seniority ni relleno: lo que tienen en común los títulos del grupo. */
  core: string
  /** Postulaciones de todos los usuarios con un título de este grupo. */
  count: number
  examples: string[]
}

export interface RolesQueue {
  pending: PendingTitleGroup[]
  pendingGroups: number
  pendingApplications: number
  totalApplications: number
  /** Postulaciones sin rol que el diccionario actual ya sabe clasificar. */
  reclassifiable: number
  /**
   * La cola se armó con una parte de los títulos pendientes (los de más peso):
   * `pendingGroups` y `reclassifiable` son un mínimo.
   */
  partial: boolean
  roles: Array<{ id: string; name: string }>
}

export interface ReclassifyProgress {
  /** Postulaciones que quedaron con rol en esta llamada. */
  reclassified: number
  /** Última postulación revisada cuando quedan más por revisar; null si se revisaron todas. */
  nextCursor: string | null
}

async function requireAdmin() {
  if (!(await isAdminSession())) throw new Error("Forbidden")
}

/**
 * Vuelve a clasificar las postulaciones sin rol con el diccionario actual, por tandas y con un tope por
 * llamada: el volumen lo ponen los usuarios y una sola llamada no puede recorrerlas todas.
 * `after` es el cursor que devolvió la llamada anterior.
 */
async function reclassifyPending(after?: string): Promise<ReclassifyProgress> {
  invalidateRoles()
  const { dictionary } = await getRoleCatalog()

  let reclassified = 0
  let scanned = 0
  // Se avanza por id: las que el diccionario no reconoce siguen sin rol y volverían a salir en cada lectura
  let lastId = after
  while (scanned < RECLASSIFY_MAX_PER_CALL) {
    const pending = await prisma.jobApplication.findMany({
      where: { canonicalPositionId: null, ...(lastId ? { id: { gt: lastId } } : {}) },
      select: { id: true, jobTitle: true },
      orderBy: { id: 'asc' },
      take: RECLASSIFY_BATCH
    })
    if (pending.length === 0) return { reclassified, nextCursor: null }
    lastId = pending[pending.length - 1].id
    scanned += pending.length

    // Un UPDATE por combinación de rol y nivel, no uno por postulación
    const idsByTarget = new Map<string, { roleId: string; seniority: string | null; ids: string[] }>()
    for (const application of pending) {
      const { roleId, seniority } = classifyTitle(application.jobTitle, dictionary)
      if (!roleId) continue
      const key = `${roleId}|${seniority}`
      const target = idsByTarget.get(key) ?? { roleId, seniority, ids: [] }
      target.ids.push(application.id)
      idsByTarget.set(key, target)
    }

    for (const { roleId, seniority, ids } of idsByTarget.values()) {
      const { count } = await prisma.jobApplication.updateMany({
        where: { id: { in: ids }, canonicalPositionId: null },
        // Si el título no dice el nivel se deja el guardado (el que dedujo la IA al cargar la oferta)
        data: seniority ? { canonicalPositionId: roleId, seniority } : { canonicalPositionId: roleId }
      })
      reclassified += count
    }

    if (pending.length < RECLASSIFY_BATCH) return { reclassified, nextCursor: null }
  }
  return { reclassified, nextCursor: lastId ?? null }
}

export async function getRolesQueue(): Promise<RolesQueue> {
  await requireAdmin()

  // Por título: sus postulaciones y su peso en el orden, donde cada perfil suma hasta un tope. Así una
  // cuenta que repite un título no pasa adelante de los que comparten varias, y los títulos sueltos de
  // una sola cuenta quedan al final, que es lo que recorta el LIMIT.
  const [titles, pendingApplications, totalApplications, { dictionary, names }] = await Promise.all([
    prisma.$queryRaw<Array<{ jobTitle: string; applications: number; weight: number }>>`
      SELECT "jobTitle",
             SUM("n")::int AS "applications",
             SUM(LEAST("n", ${QUEUE_WEIGHT_PER_PROFILE}::int))::int AS "weight"
      FROM (
        SELECT "jobTitle", COUNT(*) AS "n"
        FROM "JobApplication"
        WHERE "canonicalPositionId" IS NULL
        GROUP BY "jobTitle", "profileId"
      ) AS "per_profile"
      GROUP BY "jobTitle"
      ORDER BY "weight" DESC, "jobTitle" ASC
      LIMIT ${QUEUE_SCAN_TITLES}::int`,
    prisma.jobApplication.count({ where: { canonicalPositionId: null } }),
    prisma.jobApplication.count(),
    getRoleCatalog()
  ])

  let reclassifiable = 0
  const groups = new Map<string, PendingTitleGroup & { weight: number }>()
  for (const title of titles) {
    const { jobTitle } = title
    const applications = Number(title.applications)
    const { roleId, core } = classifyTitle(jobTitle, dictionary)
    if (roleId) {
      reclassifiable += applications
      continue
    }
    const key = aliasKey(core) || aliasKey(jobTitle)
    const group = groups.get(key) ?? { core: core || jobTitle, count: 0, weight: 0, examples: [] }
    group.count += applications
    group.weight += Number(title.weight)
    if (group.examples.length < 3) group.examples.push(jobTitle)
    groups.set(key, group)
  }

  const pending = Array.from(groups.values()).sort((a, b) => b.weight - a.weight || b.count - a.count)

  return {
    pending: pending.slice(0, QUEUE_SIZE).map(({ core, count, examples }) => ({ core, count, examples })),
    pendingGroups: pending.length,
    pendingApplications,
    totalApplications,
    reclassifiable,
    partial: titles.length >= QUEUE_SCAN_TITLES,
    roles: Array.from(names, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "es"))
  }
}

const phrase = z
  .string()
  .trim()
  .min(1, "Escribí la frase que identifica al rol.")
  .max(LIMITS.title)
  .refine((value) => aliasKey(value).length > 0, "La frase no tiene letras ni números.")
  .refine(
    (value) => tokenizeText(value).length <= MAX_ALIAS_WORDS,
    `La frase puede tener hasta ${MAX_ALIAS_WORDS} palabras: dejá solo las que identifican al rol.`
  )

const assignSchema = z.object({ phrase, roleId: z.string().min(1) })

/** Declara que los títulos que contienen una frase corresponden a un rol, y reclasifica los pendientes. */
export async function assignTitlePhrase(
  input: z.input<typeof assignSchema>
): Promise<ActionResult<ReclassifyProgress>> {
  await requireAdmin()

  const parsed = assignSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }
  }
  const aliasText = aliasKey(parsed.data.phrase)

  const role = await prisma.canonicalPosition.findUnique({
    where: { id: parsed.data.roleId },
    select: { id: true }
  })
  if (!role) {
    return { ok: false, code: "NOT_FOUND", message: "Ese rol ya no existe." }
  }

  const taken = await prisma.positionAlias.findUnique({
    where: { aliasText },
    select: { canonicalPositionId: true, canonicalPosition: { select: { name: true } } }
  })
  if (taken && taken.canonicalPositionId !== role.id) {
    return {
      ok: false,
      code: "ALIAS_TAKEN",
      message: `Esa frase ya identifica a "${taken.canonicalPosition.name}".`
    }
  }
  if (!taken) {
    await prisma.positionAlias.create({ data: { aliasText, canonicalPositionId: role.id } })
  }

  return { ok: true, data: await reclassifyPending() }
}

const createSchema = z.object({
  name: z.string().trim().min(1, "El rol necesita un nombre.").max(LIMITS.keywordLength),
  phrase
})

/** Crea un rol nuevo, reconocible por su nombre y por la frase indicada. */
export async function createRole(
  input: z.input<typeof createSchema>
): Promise<ActionResult<ReclassifyProgress>> {
  await requireAdmin()

  const parsed = createSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }
  }
  const { name } = parsed.data
  const aliasTexts = Array.from(new Set([aliasKey(name), aliasKey(parsed.data.phrase)].filter(Boolean)))

  const [existingRole, takenAlias, sector] = await Promise.all([
    prisma.canonicalPosition.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true }
    }),
    prisma.positionAlias.findFirst({
      where: { aliasText: { in: aliasTexts } },
      select: { canonicalPosition: { select: { name: true } } }
    }),
    // El sector de la semilla, por nombre: con más de un sector, "el primero que salga" no es siempre el mismo
    prisma.sector.findFirst({ where: { name: SEED_SECTOR, isActive: true }, select: { id: true } })
  ])
  if (existingRole) {
    return { ok: false, code: "DUPLICATE", message: "Ya existe un rol con ese nombre. Asigná la frase a ese rol." }
  }
  if (takenAlias) {
    return {
      ok: false,
      code: "ALIAS_TAKEN",
      message: `Ese nombre o esa frase ya identifican a "${takenAlias.canonicalPosition.name}".`
    }
  }

  await prisma.canonicalPosition.create({
    data: {
      name,
      sectorId: sector?.id,
      aliases: { create: aliasTexts.map((aliasText) => ({ aliasText })) }
    }
  })

  return { ok: true, data: await reclassifyPending() }
}

// El cursor es el id de una postulación, tal como lo devolvió la llamada anterior
const reclassifySchema = z.object({ after: z.string().min(1).max(64).optional() }).optional()

/**
 * Clasifica las postulaciones sin rol con el diccionario actual (por ejemplo, después de ampliar la semilla).
 * Revisa hasta un tope por llamada: mientras devuelva `nextCursor`, hay que volver a llamarla con `after`.
 */
export async function reclassifyPendingTitles(
  input?: z.input<typeof reclassifySchema>
): Promise<ActionResult<ReclassifyProgress>> {
  await requireAdmin()

  const parsed = reclassifySchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }
  }
  return { ok: true, data: await reclassifyPending(parsed.data?.after) }
}
