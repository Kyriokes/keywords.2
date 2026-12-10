'use server'

import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { withProfileLock } from "@/lib/profileLock"
import {
  AGENT_TOKEN_TTL_MS,
  agentTokenExpiry,
  generateAgentToken,
  hashAgentToken,
  isAgentTokenExpired,
  tokenDisplayPrefix
} from "@/lib/agent/tokens"
import { z } from "zod"
import { LIMITS, isRecordId, type ActionResult } from "@/lib/validation"

/** Nombre para reconocer el token en la lista: recortado, y con uno por defecto si viene vacío. */
const tokenNameSchema = z.string().transform((value) => value.trim().slice(0, LIMITS.agentTokenName) || "Claude Code")

export interface AgentTokenSummary {
  id: string
  name: string
  prefix: string
  createdAt: string
  lastUsedAt: string | null
  /** Cuándo deja de servir; pasado ese día hay que generar otro. */
  expiresAt: string
  /** Ya venció o lleva 90 días sin usarse: el servidor MCP lo rechaza. */
  expired: boolean
}

async function requireUserId() {
  const session = await auth()
  if (!session?.user?.id) throw new Error("Unauthorized")
  return session.user.id
}

/** Tokens activos del usuario, sin el valor (solo se muestra al crearlo). */
export async function listAgentTokens(): Promise<AgentTokenSummary[]> {
  const userId = await requireUserId()
  const tokens = await prisma.agentToken.findMany({
    where: { userId, revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, prefix: true, createdAt: true, lastUsedAt: true, expiresAt: true }
  })
  return tokens.map((token) => ({
    ...token,
    createdAt: token.createdAt.toISOString(),
    lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
    expiresAt: agentTokenExpiry(token).toISOString(),
    expired: isAgentTokenExpired(token)
  }))
}

/** Crea un token y lo devuelve una única vez; en la base queda solo su hash. */
export async function createAgentToken(name: string): Promise<ActionResult<{ token: string; summary: AgentTokenSummary }>> {
  const userId = await requireUserId()

  const parsedName = tokenNameSchema.safeParse(name)
  if (!parsedName.success) return { ok: false, code: "INVALID_INPUT", message: "El nombre del token no es válido." }
  const label = parsedName.data
  const now = new Date()
  const token = generateAgentToken()
  // Contar y crear con un candado por usuario (el mismo mecanismo que el del perfil, con otra clave):
  // sin él, varios pedidos simultáneos leen el mismo conteo y pasan todos el máximo
  const created = await withProfileLock(`agent-tokens:${userId}`, async (tx) => {
    // Los vencidos no ocupan lugar: si no, diez tokens viejos impedirían generar uno nuevo
    const active = await tx.agentToken.count({
      where: {
        userId,
        revokedAt: null,
        OR: [
          { expiresAt: { gt: now } },
          { expiresAt: null, createdAt: { gt: new Date(now.getTime() - AGENT_TOKEN_TTL_MS) } }
        ]
      }
    })
    if (active >= LIMITS.agentTokens) return null

    return tx.agentToken.create({
      data: {
        userId,
        name: label,
        tokenHash: hashAgentToken(token),
        prefix: tokenDisplayPrefix(token),
        expiresAt: new Date(now.getTime() + AGENT_TOKEN_TTL_MS)
      },
      select: { id: true, name: true, prefix: true, createdAt: true, expiresAt: true }
    })
  })
  if (!created) {
    return {
      ok: false,
      code: "LIMIT_REACHED",
      message: `Podés tener hasta ${LIMITS.agentTokens} tokens activos. Revocá uno que no uses.`
    }
  }

  revalidatePath("/user/connect")
  return {
    ok: true,
    data: {
      token,
      summary: {
        ...created,
        createdAt: created.createdAt.toISOString(),
        lastUsedAt: null,
        expiresAt: agentTokenExpiry(created).toISOString(),
        expired: false
      }
    }
  }
}

export async function revokeAgentToken(id: string): Promise<void> {
  const userId = await requireUserId()
  // Sin un id de texto el filtro quedaría solo por usuario y revocaría todos sus tokens
  if (!isRecordId(id)) throw new Error("Invalid input")
  // updateMany con userId: un id ajeno no revoca nada
  await prisma.agentToken.updateMany({
    where: { id, userId, revokedAt: null },
    data: { revokedAt: new Date() }
  })
  revalidatePath("/user/connect")
}

/** Revoca todos los tokens del usuario de una vez (por ejemplo, si se filtró alguno y no sabe cuál). */
export async function revokeAllAgentTokens(): Promise<void> {
  const userId = await requireUserId()
  await prisma.agentToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() }
  })
  revalidatePath("/user/connect")
}
