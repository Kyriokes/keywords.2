'use server'

import fuzzysort from "fuzzysort"
import { z } from "zod"
import prisma from "@/lib/prisma"
import { isAdminSession } from "@/lib/auth-guards"
import { aliasKey, exactSpelling } from "@/lib/keywords/core"
import { KEYWORD_CATEGORIES, toKeywordCategory, type KeywordCategory } from "@/lib/keywords/categories"
import { getDictionary, invalidateDictionary, keywordName } from "@/lib/keywords/dictionary"
import { mergeKeywordInto } from "@/lib/keywords/merge"
import { suggestMergeTargets } from "@/lib/keywords/suggest"
import { LIMITS, firstIssueMessage, type ActionResult } from "@/lib/validation"

const QUEUE_SIZE = 50
// Pendientes que se revisan, como máximo, para contar los que ya son alias de una entrada
const KNOWN_ALIAS_SCAN = 5_000
// Lote de lectura y tope de fusiones por llamada de "Fusionarlos todos": lo que falte queda para la siguiente
const MERGE_BATCH = 500
const MERGE_MAX_PER_CALL = 500

export interface DictionaryTarget {
  id: string
  name: string
}

export interface PendingKeyword {
  id: string
  name: string
  /** Postulaciones que la piden, sumando las de todos los usuarios. */
  applications: number
  /** Entrada del diccionario que ya tiene este término como alias; solo queda fusionarlos. */
  sameAs: DictionaryTarget | null
  /** Otras entradas del diccionario a las que podría corresponder. */
  suggestions: DictionaryTarget[]
}

export interface DictionaryQueue {
  pending: PendingKeyword[]
  pendingTotal: number
  /**
   * Pendientes que ya son alias de una entrada: se pueden fusionar todos juntos.
   * Se cuenta sobre los primeros miles de pendientes; con una cola más larga es un mínimo.
   */
  knownAliases: number
  dictionarySize: number
  /** Porcentaje de menciones en postulaciones que ya usan un término verificado; null si no hay menciones. */
  verifiedShare: number | null
}

async function requireAdmin() {
  if (!(await isAdminSession())) throw new Error("Forbidden")
}

// Solo entran a la cola las que piden postulaciones: es lo que afecta las métricas
const pendingWhere = { isApproved: false, isBlocked: false, jobApplications: { some: {} } }

export async function getDictionaryQueue(): Promise<DictionaryQueue> {
  await requireAdmin()

  // La cola puede crecer con lo que cargan los usuarios: se trae solo la página que se muestra,
  // el total se cuenta aparte y la revisión de alias conocidos lee una tanda acotada y liviana.
  const [page, pendingTotal, aliasCandidates, mentions, verifiedMentions, dictionary] = await Promise.all([
    prisma.keyword.findMany({
      where: pendingWhere,
      select: {
        id: true,
        displayName: true,
        canonicalText: true,
        _count: { select: { jobApplications: true } }
      },
      orderBy: [{ jobApplications: { _count: 'desc' } }, { id: 'asc' }],
      take: QUEUE_SIZE
    }),
    prisma.keyword.count({ where: pendingWhere }),
    prisma.keyword.findMany({
      where: pendingWhere,
      select: { displayName: true, canonicalText: true },
      orderBy: { id: 'asc' },
      take: KNOWN_ALIAS_SCAN
    }),
    prisma.jobApplicationKeyword.count({ where: { keyword: { isBlocked: false } } }),
    prisma.jobApplicationKeyword.count({ where: { keyword: { isApproved: true, isBlocked: false } } }),
    getDictionary()
  ])

  const knownAliases = aliasCandidates.filter((keyword) => dictionary.index.has(aliasKey(keywordName(keyword)))).length

  return {
    pending: page.map((keyword) => {
      const name = keywordName(keyword)
      const { sameAs, similar } = suggestMergeTargets(name, dictionary)

      return {
        id: keyword.id,
        name,
        applications: keyword._count.jobApplications,
        sameAs,
        suggestions: similar
      }
    }),
    pendingTotal,
    knownAliases,
    dictionarySize: dictionary.keywords.size,
    verifiedShare: mentions > 0 ? Math.round((verifiedMentions / mentions) * 100) : null
  }
}

export async function searchDictionary(query: string): Promise<DictionaryTarget[]> {
  await requireAdmin()

  if (typeof query !== "string" || !query.trim()) return []

  const { keywords } = await getDictionary()
  return fuzzysort
    .go(query.trim().slice(0, LIMITS.keywordLength), Array.from(keywords.values()), { key: "name", limit: 8 })
    .map((result) => ({ id: result.obj.id, name: result.obj.name }))
}

const approveSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().trim().min(1, "El nombre no puede estar vacío.").max(LIMITS.keywordLength),
  category: z.enum(KEYWORD_CATEGORIES),
  // Para nombres que también son palabras comunes ("Make", "Rest"): en texto libre solo con esta escritura
  exact: z.boolean().optional()
})

const EXACT_NEEDS_ONE_WORD = "La escritura exacta solo vale para un nombre de una sola palabra."

/**
 * Pasa un término sin verificar al diccionario, con su nombre visible y su categoría.
 * Con `exact`, el alias del nombre solo coincide en CVs y ofertas escrito exactamente así.
 */
export async function approveKeyword(input: z.input<typeof approveSchema>): Promise<ActionResult> {
  await requireAdmin()

  const parsed = approveSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }
  }
  const { id, displayName, category, exact } = parsed.data

  const exactText = exact ? exactSpelling(displayName) : null
  if (exact && !exactText) {
    return { ok: false, code: "INVALID_INPUT", message: EXACT_NEEDS_ONE_WORD }
  }

  const keyword = await prisma.keyword.findUnique({
    where: { id },
    select: { displayName: true, canonicalText: true }
  })
  if (!keyword) {
    return { ok: false, code: "NOT_FOUND", message: "Ese término ya no existe." }
  }

  const keys = Array.from(new Set([aliasKey(displayName), aliasKey(keywordName(keyword))].filter(Boolean)))
  const taken = await prisma.keywordAlias.findFirst({
    where: { aliasText: { in: keys }, NOT: { keywordId: id } },
    select: { keyword: { select: { displayName: true, canonicalText: true } } }
  })
  if (taken) {
    return {
      ok: false,
      code: "ALIAS_TAKEN",
      message: `Ese nombre ya corresponde a "${keywordName(taken.keyword)}". Usá Fusionar.`
    }
  }

  await prisma.$transaction([
    prisma.keyword.update({
      where: { id },
      data: { displayName, category, isApproved: true, source: "admin" }
    }),
    prisma.keywordAlias.createMany({
      data: keys.map((aliasText) => ({ aliasText, keywordId: id })),
      skipDuplicates: true
    }),
    ...(exactText
      ? [prisma.keywordAlias.updateMany({ where: { keywordId: id, aliasText: aliasKey(displayName) }, data: { exactText } })]
      : [])
  ])

  invalidateDictionary()
  return { ok: true, data: undefined }
}

const mergeSchema = z.object({
  sourceId: z.string().min(1),
  targetId: z.string().min(1),
  // Si viene, el término fusionado queda como alias de escritura exacta, escrito así
  exactText: z.string().max(LIMITS.keywordLength).optional()
})

/**
 * Declara que un término sin verificar es una variante de una entrada del diccionario.
 * Con `exactText`, el alias que deja el término solo coincide en texto libre con esa escritura.
 */
export async function mergeKeyword(input: z.input<typeof mergeSchema>): Promise<ActionResult> {
  await requireAdmin()

  const parsed = mergeSchema.safeParse(input)
  if (!parsed.success || parsed.data.sourceId === parsed.data.targetId) {
    return { ok: false, code: "INVALID_INPUT", message: "Elegí una entrada distinta para fusionar." }
  }
  const { sourceId, targetId } = parsed.data

  const [source, target] = await Promise.all([
    prisma.keyword.findUnique({ where: { id: sourceId }, select: { isApproved: true, displayName: true, canonicalText: true } }),
    prisma.keyword.findUnique({ where: { id: targetId }, select: { isApproved: true, isBlocked: true } })
  ])
  if (!source || !target) {
    return { ok: false, code: "NOT_FOUND", message: "Alguno de los términos ya no existe." }
  }
  // Solo se fusiona hacia el diccionario, y nunca se borra una entrada ya verificada
  if (source.isApproved || !target.isApproved || target.isBlocked) {
    return { ok: false, code: "INVALID_INPUT", message: "Solo se puede fusionar un término sin verificar con una entrada del diccionario." }
  }

  let exactText: string | null = null
  if (parsed.data.exactText !== undefined) {
    exactText = exactSpelling(parsed.data.exactText)
    const sourceKey = aliasKey(keywordName(source))
    if (!exactText || aliasKey(exactText) !== sourceKey) {
      return { ok: false, code: "INVALID_INPUT", message: "La escritura exacta tiene que ser el mismo término, en una sola palabra." }
    }
    // Si el destino ya tenía ese alias, su escritura es una decisión anterior: se cambia desde el editor
    const owner = await prisma.keywordAlias.findUnique({ where: { aliasText: sourceKey }, select: { keywordId: true } })
    if (owner && owner.keywordId !== sourceId) {
      return { ok: false, code: "INVALID_INPUT", message: "Ese término ya es alias de una entrada: su escritura se cambia desde el editor." }
    }
  }

  await prisma.$transaction(async (tx) => {
    await mergeKeywordInto(tx, sourceId, targetId)
    if (exactText) {
      await tx.keywordAlias.updateMany({ where: { keywordId: targetId, aliasText: aliasKey(exactText) }, data: { exactText } })
    }
  })

  invalidateDictionary()
  return { ok: true, data: undefined }
}

/**
 * Marca un término como ruido: deja de mostrarse y de contar en las métricas. Vale también para una
 * entrada ya aprobada (sale del diccionario sin perder nombre ni alias) y se deshace con unblockKeyword.
 */
export async function blockKeyword(id: string): Promise<ActionResult> {
  await requireAdmin()

  if (typeof id !== "string" || !id) {
    return { ok: false, code: "INVALID_INPUT", message: "Término inválido." }
  }

  const { count } = await prisma.keyword.updateMany({
    where: { id, isBlocked: false },
    data: { isBlocked: true }
  })
  if (count === 0) {
    return { ok: false, code: "NOT_FOUND", message: "Ese término ya no existe o ya está bloqueado." }
  }

  invalidateDictionary()
  return { ok: true, data: undefined }
}

/**
 * Deshace una aprobación: la entrada sale del diccionario verificado y vuelve a ser un término
 * pendiente (aparece en la cola si alguna postulación la pide, y siempre en el buscador del editor,
 * desde donde se vuelve a aprobar o se bloquea). Conserva nombre, categoría y alias.
 */
export async function unapproveKeyword(id: string): Promise<ActionResult> {
  await requireAdmin()

  if (typeof id !== "string" || !id) {
    return { ok: false, code: "INVALID_INPUT", message: "Entrada inválida." }
  }

  const { count } = await prisma.keyword.updateMany({
    where: { id, isApproved: true },
    // source "admin" sin aprobar es la marca de esta decisión: la semilla no la vuelve a aprobar
    data: { isApproved: false, source: "admin" }
  })
  if (count === 0) {
    return { ok: false, code: "NOT_FOUND", message: "Esa entrada ya no está en el diccionario." }
  }

  invalidateDictionary()
  return { ok: true, data: undefined }
}

/**
 * Fusiona de una vez todos los términos sin verificar que el diccionario ya tiene como alias
 * de una entrada (por ejemplo "ai" → Inteligencia Artificial). Es lo mismo que resolverlos
 * uno por uno desde la cola. Lee los pendientes por lotes y fusiona hasta MERGE_MAX_PER_CALL por
 * llamada: si quedan más, la cola los sigue mostrando y se vuelve a pedir.
 */
export async function mergeKnownAliases(): Promise<ActionResult<{ merged: number }>> {
  await requireAdmin()

  invalidateDictionary()
  const dictionary = await getDictionary()

  let merged = 0
  // Se avanza por id y no con cursor: la fusión borra la keyword de origen y un cursor borrado corta la lectura
  let lastId: string | undefined
  while (merged < MERGE_MAX_PER_CALL) {
    const pending = await prisma.keyword.findMany({
      where: { isApproved: false, isBlocked: false, ...(lastId ? { id: { gt: lastId } } : {}) },
      select: { id: true, displayName: true, canonicalText: true },
      orderBy: { id: 'asc' },
      take: MERGE_BATCH
    })
    if (pending.length === 0) break
    lastId = pending[pending.length - 1].id

    for (const keyword of pending) {
      if (merged >= MERGE_MAX_PER_CALL) break
      const owner = dictionary.index.get(aliasKey(keywordName(keyword)))
      if (!owner || owner.keywordId === keyword.id) continue

      await prisma.$transaction((tx) => mergeKeywordInto(tx, keyword.id, owner.keywordId))
      merged++
    }
    if (pending.length < MERGE_BATCH) break
  }

  invalidateDictionary()
  return { ok: true, data: { merged } }
}

export interface DictionaryEntry {
  id: string
  name: string
  category: KeywordCategory
  blocked: boolean
  /** Un admin la sacó del diccionario (Desaprobar): se puede volver a aprobar o bloquear. */
  unapproved: boolean
  /** El alias de su nombre exige la escritura exacta en texto libre. */
  exact: boolean
  /** Postulaciones que la piden, sumando las de todos los usuarios. */
  applications: number
  aliases: number
}

/**
 * Busca entradas del diccionario por nombre o por alias: las aprobadas, las bloqueadas y las que un
 * admin desaprobó (si ninguna postulación las pide no están en la cola, y este es el único lugar
 * desde el que se pueden volver a aprobar).
 */
export async function searchDictionaryEntries(query: string): Promise<DictionaryEntry[]> {
  await requireAdmin()

  const text = typeof query === "string" ? query.trim().slice(0, LIMITS.keywordLength) : ""
  if (text.length < 2) return []

  const key = aliasKey(text)
  const entries = await prisma.keyword.findMany({
    where: {
      AND: [
        { OR: [{ isApproved: true }, { isBlocked: true }, { isApproved: false, isBlocked: false, source: "admin" }] },
        {
          OR: [
            { displayName: { contains: text, mode: 'insensitive' } },
            { canonicalText: { contains: text, mode: 'insensitive' } },
            ...(key ? [{ aliases: { some: { aliasText: { contains: key } } } }] : [])
          ]
        }
      ]
    },
    select: {
      id: true,
      displayName: true,
      canonicalText: true,
      category: true,
      isApproved: true,
      isBlocked: true,
      aliases: { select: { aliasText: true, exactText: true } },
      _count: { select: { jobApplications: true } }
    },
    orderBy: { jobApplications: { _count: 'desc' } },
    take: 20
  })

  return entries.map((entry) => {
    const name = keywordName(entry)
    const nameKey = aliasKey(name)
    return {
      id: entry.id,
      name,
      category: toKeywordCategory(entry.category),
      blocked: entry.isBlocked,
      unapproved: !entry.isApproved && !entry.isBlocked,
      exact: entry.aliases.some((alias) => alias.aliasText === nameKey && alias.exactText !== null),
      applications: entry._count.jobApplications,
      aliases: entry.aliases.length
    }
  })
}

export interface KeywordAliasInfo {
  id: string
  /** La escritura exacta si la exige; si no, la clave con la que se compara ("nodejs"). */
  text: string
  exact: boolean
  /** Es el alias del nombre de la entrada: no se borra, se cambia renombrándola. */
  isName: boolean
}

// Una entrada tiene pocos alias; el tope es solo para que la respuesta nunca sea enorme
const ALIASES_PER_ENTRY = 200

/** Alias de una entrada, para revisarlos y borrar los que sobran desde el editor. */
export async function getKeywordAliases(id: string): Promise<KeywordAliasInfo[]> {
  await requireAdmin()

  if (typeof id !== "string" || !id) return []

  const keyword = await prisma.keyword.findUnique({
    where: { id },
    select: { displayName: true, canonicalText: true }
  })
  if (!keyword) return []

  const nameKey = aliasKey(keywordName(keyword))
  const aliases = await prisma.keywordAlias.findMany({
    where: { keywordId: id },
    select: { id: true, aliasText: true, exactText: true },
    orderBy: { aliasText: 'asc' },
    take: ALIASES_PER_ENTRY
  })

  return aliases.map((alias) => ({
    id: alias.id,
    text: alias.exactText ?? alias.aliasText,
    exact: alias.exactText !== null,
    isName: alias.aliasText === nameKey
  }))
}

const deleteAliasSchema = z.object({
  keywordId: z.string().min(1),
  aliasId: z.string().min(1)
})

/** Borra un alias de una entrada: ese texto deja de contar como la keyword en CVs y ofertas. */
export async function deleteKeywordAlias(input: z.input<typeof deleteAliasSchema>): Promise<ActionResult> {
  await requireAdmin()

  const parsed = deleteAliasSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, code: "INVALID_INPUT", message: "Alias inválido." }
  }
  const { keywordId, aliasId } = parsed.data

  const alias = await prisma.keywordAlias.findFirst({
    where: { id: aliasId, keywordId },
    select: { aliasText: true, keyword: { select: { displayName: true, canonicalText: true } } }
  })
  if (!alias) {
    return { ok: false, code: "NOT_FOUND", message: "Ese alias ya no existe." }
  }
  // Sin el alias de su nombre la entrada no se reconocería ni por cómo se llama
  if (alias.aliasText === aliasKey(keywordName(alias.keyword))) {
    return { ok: false, code: "INVALID_INPUT", message: "Ese alias es el nombre de la entrada: cambiale el nombre o bloqueala." }
  }

  await prisma.keywordAlias.deleteMany({ where: { id: aliasId, keywordId } })

  invalidateDictionary()
  return { ok: true, data: undefined }
}

/**
 * Cambia el nombre visible o la categoría de una entrada ya aprobada. Con `exact` además pone (true)
 * o saca (false) la escritura exacta del alias de su nombre; sin `exact` queda como estaba.
 */
export async function updateKeyword(input: z.input<typeof approveSchema>): Promise<ActionResult> {
  await requireAdmin()

  const parsed = approveSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }
  }
  const { id, displayName, category, exact } = parsed.data

  const exactText = exact ? exactSpelling(displayName) : null
  if (exact && !exactText) {
    return { ok: false, code: "INVALID_INPUT", message: EXACT_NEEDS_ONE_WORD }
  }

  const keyword = await prisma.keyword.findUnique({ where: { id }, select: { isApproved: true } })
  if (!keyword?.isApproved) {
    return { ok: false, code: "NOT_FOUND", message: "Esa entrada ya no está en el diccionario." }
  }

  // El nombre nuevo también tiene que identificar a esta entrada, y a ninguna otra
  const aliasText = aliasKey(displayName)
  const taken = await prisma.keywordAlias.findUnique({
    where: { aliasText },
    select: { keywordId: true, keyword: { select: { displayName: true, canonicalText: true } } }
  })
  if (taken && taken.keywordId !== id) {
    return {
      ok: false,
      code: "ALIAS_TAKEN",
      message: `Ese nombre ya corresponde a "${keywordName(taken.keyword)}".`
    }
  }

  await prisma.$transaction([
    prisma.keyword.update({ where: { id }, data: { displayName, category } }),
    prisma.keywordAlias.createMany({ data: [{ aliasText, keywordId: id }], skipDuplicates: true }),
    ...(exact === undefined
      ? []
      : [prisma.keywordAlias.updateMany({ where: { keywordId: id, aliasText }, data: { exactText } })])
  ])

  invalidateDictionary()
  return { ok: true, data: undefined }
}

/**
 * Saca el bloqueo de un término: vuelve a contar en las métricas y a la cola de revisión, o al
 * diccionario si era una entrada aprobada.
 */
export async function unblockKeyword(id: string): Promise<ActionResult> {
  await requireAdmin()

  if (typeof id !== "string" || !id) {
    return { ok: false, code: "INVALID_INPUT", message: "Término inválido." }
  }

  const { count } = await prisma.keyword.updateMany({
    where: { id, isBlocked: true },
    data: { isBlocked: false }
  })
  if (count === 0) {
    return { ok: false, code: "NOT_FOUND", message: "Ese término no está bloqueado." }
  }

  invalidateDictionary()
  return { ok: true, data: undefined }
}
