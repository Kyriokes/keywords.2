'use server'

import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { boardKey, suggestAtsBoards, type BoardSuggestion } from "@/lib/ingest/boards"
import { deadBoards } from "@/lib/ingest/deadBoards"
import { employerName, employersByName, searchEmployers, type Employer } from "@/lib/ingest/employers"
import { previewSearch } from "@/lib/ingest/preview"
import { runSavedSearch, type SearchDecision } from "@/lib/ingest/run"
import { loadSearchSettings } from "@/lib/ingest/settings"
import type { SourceStats } from "@/lib/ingest/stats"
import { AGGREGATOR_SOURCES, parseAtsBoard } from "@/lib/ingest/sources"
import { listPreferences, type PreferenceRow } from "@/lib/preferences/preferences"
import { isRateLimitedShared } from "@/lib/rateLimit"
import { LIMITS, firstIssueMessage, jobSearchSettingsSchema, type ActionResult } from "@/lib/validation"

export interface DeadBoard {
  /** Como está en las empresas seguidas. */
  board: string
  /** La misma empresa en otra dirección del directorio, sin las que ya se siguen. */
  alternatives: Employer[]
}

export interface JobSearchSettingsData {
  enabled: boolean
  sources: string[]
  atsBoards: string[]
  minScore: number
  maxPerRun: number
  workModes: string[]
  seniorityPolicy: string
  /** Sueldo (USD por mes) que tiene que superar una oferta para aceptar mudarse; null = nunca. */
  minRelocationSalaryUsd: number | null
  /** Match desde el que una oferta sin advertencias y con formulario externo entra aprobada; null = nunca. */
  autoApproveMinScore: number | null
  /** Sueldo mínimo publicado (USD por mes) para no descartar la oferta; null = no mirar el sueldo. */
  minSalaryUsdMonthly: number | null
  /** Sueldo mínimo en pesos para ofertas locales; lo usa Claude, no el filtro. */
  minSalaryArsMonthly: number | null
  /** Postulaciones a la misma empresa en 30 días. */
  maxPerCompanyPerMonth: number
  lastRunAt: string | null
  lastResult: string | null
  /** Empresas que aparecen en los links de las ofertas y todavía no se siguen. */
  suggestedBoards: BoardSuggestion[]
  /** Empresas seguidas que dejaron de responder: se marcan, nunca se sacan solas. */
  deadBoards: DeadBoard[]
  /** Tecnologías y empresas a evitar y frases que descartan: lo que cargó el usuario y lo aprendido de sus descartes. */
  preferences: PreferenceRow[]
}

// Ofertas recientes que se miran para sugerir empresas
const SUGGESTION_SAMPLE = 1_000

// Búsquedas recientes que se miran para saber qué empresas dejaron de responder: de sobra para juntar tres consultas
const DEAD_BOARD_RUNS = 30
/** Otras direcciones que se ofrecen para una empresa que dejó de responder, como mucho. */
const MAX_ALTERNATIVES = 5

// El buscador de empresas consulta mientras se escribe
const EMPLOYER_SEARCHES_PER_MINUTE = 60

type EditableSettings = Pick<
  JobSearchSettingsData,
  | "enabled"
  | "sources"
  | "atsBoards"
  | "minScore"
  | "maxPerRun"
  | "workModes"
  | "seniorityPolicy"
  | "minRelocationSalaryUsd"
  | "autoApproveMinScore"
  | "minSalaryUsdMonthly"
  | "minSalaryArsMonthly"
  | "maxPerCompanyPerMonth"
>

// Probar filtros consulta las mismas APIs pero no guarda nada: unas pocas veces cada media hora (antes eran 30 por
// hora, contra 1 por hora de la búsqueda real), contadas en la base para que el tope valga entre todas las
// instancias. La ventana es la misma que dura el caché de respuestas: la primera prueba trae y las demás reutilizan.
const PREVIEW_MAX = 6
const PREVIEW_WINDOW_MS = 30 * 60 * 1000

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

/** Valida la configuración del panel; la comparten guardar y probar filtros. */
function parseSettings(data: EditableSettings): ActionResult<EditableSettings> {
  const parsed = jobSearchSettingsSchema.safeParse(data)
  if (!parsed.success) return { ok: false, code: "INVALID_INPUT", message: firstIssueMessage(parsed.error) }
  const input = parsed.data

  const invalid = input.atsBoards.filter((board) => !parseAtsBoard(board))
  if (invalid.length) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      message: `No reconozco: ${invalid.join(", ")}. Usá el formato greenhouse:empresa, lever:empresa, ashby:empresa, workable:empresa o smartrecruiters:empresa.`
    }
  }
  if (input.atsBoards.length > LIMITS.atsBoards) {
    return { ok: false, code: "INVALID_INPUT", message: `Podés seguir hasta ${LIMITS.atsBoards} empresas.` }
  }

  return {
    ok: true,
    data: {
      ...input,
      sources: input.sources.filter((source) => (AGGREGATOR_SOURCES as readonly string[]).includes(source))
    }
  }
}

/** Las empresas seguidas que dejaron de responder y dónde más está cada una. */
async function findDeadBoards(profileId: string, following: string[]): Promise<DeadBoard[]> {
  if (following.length === 0) return []
  const runs = await prisma.searchRun.findMany({
    where: { profileId, NOT: { bySource: { equals: {} } } },
    orderBy: { startedAt: "desc" },
    take: DEAD_BOARD_RUNS,
    select: { bySource: true }
  })
  const followed = new Set(following.map(boardKey))

  return Promise.all(
    deadBoards(runs.map((run) => (run.bySource ?? {}) as unknown as Record<string, SourceStats>), following).map(async (board) => {
      try {
        const name = (await employerName(board)) ?? board.slice(board.indexOf(":") + 1).replace(/@eu$/i, "")
        const alternatives = (await employersByName(name)).filter((employer) => !followed.has(boardKey(employer.follow)))
        return { board, alternatives: alternatives.slice(0, MAX_ALTERNATIVES) }
      } catch (error) {
        // Sin directorio no hay qué ofrecer, pero la marca vale igual y el panel tiene que cargar
        console.error("No se pudo leer el directorio de empresas", error)
        return { board, alternatives: [] }
      }
    })
  )
}

export async function getJobSearchSettings(): Promise<JobSearchSettingsData> {
  const profileId = await requireProfileId()
  const [settings, preferences, offers] = await Promise.all([
    loadSearchSettings(profileId),
    listPreferences(profileId),
    // Las más recientes alcanzan para ver de qué empresas vienen las ofertas; las descartadas no cuentan
    prisma.jobApplication.findMany({
      where: { profileId, status: { not: "SKIPPED" } },
      orderBy: { date: "desc" },
      take: SUGGESTION_SAMPLE,
      select: { link: true, applyUrl: true }
    })
  ])
  const { exists: _exists, lastRunAt, ...editable } = settings
  void _exists
  return {
    ...editable,
    lastRunAt: lastRunAt?.toISOString() ?? null,
    deadBoards: await findDeadBoards(profileId, settings.atsBoards),
    suggestedBoards: suggestAtsBoards(
      offers.map((offer) => [offer.link, offer.applyUrl]),
      settings.atsBoards
    ),
    preferences
  }
}

/** Empresas del directorio cuyo nombre coincide con lo escrito, para seguirlas. */
export async function findEmployers(query: string): Promise<ActionResult<Employer[]>> {
  const profileId = await requireProfileId()
  if (typeof query !== "string" || query.length > LIMITS.employerQuery) {
    return { ok: false, code: "INVALID_INPUT", message: `Buscá con hasta ${LIMITS.employerQuery} caracteres.` }
  }
  if (await isRateLimitedShared(`find-employers:${profileId}`, EMPLOYER_SEARCHES_PER_MINUTE, 60_000)) {
    return { ok: false, code: "RATE_LIMITED", message: "Buscaste muchas veces seguidas. Esperá un minuto y probá de nuevo." }
  }
  return { ok: true, data: await searchEmployers(query) }
}

export async function saveJobSearchSettings(data: EditableSettings): Promise<ActionResult> {
  const profileId = await requireProfileId()
  const parsed = parseSettings(data)
  if (!parsed.ok) return parsed

  await prisma.jobSearchSettings.upsert({
    where: { profileId },
    create: { profileId, ...parsed.data },
    update: parsed.data
  })
  revalidatePath("/user/queue")
  return { ok: true, data: undefined }
}

/** Corre la búsqueda ahora mismo para el usuario, sin esperar al cron. */
export async function runJobSearchNow(): Promise<ActionResult<{ summary: string; created: number }>> {
  const profileId = await requireProfileId()
  const result = await runSavedSearch(profileId, "MANUAL")
  if (result.ok) revalidatePath("/user/queue")
  return result
}

/**
 * Prueba los filtros con la configuración del panel (aunque no esté guardada): busca como siempre
 * pero no carga nada en la cola. Devuelve qué entraría y por qué se descartó cada oferta.
 * Los pedidos a los portales salen con caché, tope global por fuente y tope de tiempo (ver previewSearch).
 */
export async function previewJobSearch(
  data: EditableSettings
): Promise<ActionResult<{ summary: string; decisions: SearchDecision[]; errors: string[] }>> {
  const profileId = await requireProfileId()
  const parsed = parseSettings(data)
  if (!parsed.ok) return parsed

  if (await isRateLimitedShared(`job-search-preview:${profileId}`, PREVIEW_MAX, PREVIEW_WINDOW_MS)) {
    return { ok: false, code: "TOO_SOON", message: "Probaste los filtros varias veces seguidas. Esperá un rato y volvé a probar." }
  }

  return previewSearch(profileId, parsed.data)
}
