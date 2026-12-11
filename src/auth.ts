import NextAuth, { type NextAuthConfig } from "next-auth"
import type { Adapter, AdapterUser } from "next-auth/adapters"
import { PrismaAdapter } from "@auth/prisma-adapter"
import prisma from "@/lib/prisma"
import authConfig from "./auth.config"
import {
  ORPHAN_GRACE_MS,
  decideSignIn,
  isReplaceableOrphan,
  normalizeEmail,
  signInDenialPath,
  type SignInFacts,
} from "@/lib/auth/signInPolicy"
import { refreshTokenRole } from "@/lib/auth/tokenRefresh"

/**
 * Usuario de la sesión abierta en este navegador, si hay una.
 * El callback `signIn` no recibe el pedido: la cookie se lee con `auth()`, que corre dentro
 * de la misma ruta /api/auth/callback/<proveedor>.
 */
async function currentSessionUserId(): Promise<string | null> {
  const session = await auth()
  return session?.user?.id ?? null
}

// El adapter de Prisma, con el alta del usuario y su perfil en una sola escritura: o se crean
// los dos o ninguno. Antes el perfil se creaba en un evento, y Auth.js solo registra en el log
// los errores de los eventos: una falla dejaba la cuenta sin perfil para siempre.
const adapter: Adapter = {
  ...PrismaAdapter(prisma),
  async createUser(user) {
    // El id lo genera la base, igual que en el adapter original
    const created = await prisma.user.create({
      data: {
        name: user.name,
        email: user.email,
        image: user.image,
        emailVerified: user.emailVerified,
        profile: { create: {} },
      },
    })
    return created as AdapterUser
  },
}

const config: NextAuthConfig = {
  adapter,
  // La sesión (JWT y su duración) viene de authConfig, compartida con el proxy
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    // El callback compartido con el proxy copia id y rol al iniciar sesión. Acá, donde hay base,
    // se agrega la relectura del rol cada pocos minutos; el proxy no la hace y usa lo que diga la cookie.
    async jwt(params) {
      const token = await authConfig.callbacks.jwt(params)
      if (params.user) return { ...token, roleCheckedAt: Date.now() }
      return refreshTokenRole(
        token,
        (id) => prisma.user.findUnique({ where: { id }, select: { role: true } }),
        Date.now(),
        (error) => console.error("No se pudo releer el rol de la sesión:", error)
      )
    },
    // Corre antes de que Auth.js cree el usuario o vincule la cuenta. Las reglas están en
    // decideSignIn; acá solo se junta lo que necesitan. Si algo falla, Auth.js niega el ingreso.
    async signIn({ user, account, profile }) {
      const linkedAccount = account
        ? await prisma.account.findUnique({
            where: {
              provider_providerAccountId: {
                provider: account.provider,
                providerAccountId: account.providerAccountId,
              },
            },
            select: { userId: true },
          })
        : null
      const email = normalizeEmail(profile?.email) ?? normalizeEmail(user.email)
      // Con la cuenta ya vinculada el email no decide nada: se evita la consulta
      const emailOwner =
        !linkedAccount && email
          ? await prisma.user.findUnique({
              where: { email },
              select: { id: true, passwordHash: true, role: true, createdAt: true, _count: { select: { accounts: true } } },
            })
          : null

      const facts: SignInFacts = {
        accountType: account?.type,
        emailVerified: profile?.email_verified,
        email,
        accountOwnerId: linkedAccount?.userId ?? null,
        sessionUserId: await currentSessionUserId(),
        emailOwnerId: emailOwner?.id ?? null,
      }

      // Un alta anterior creó el usuario pero falló al vincularle la cuenta: sin cuenta nunca tuvo sesión
      // ni datos. Se borra (con su perfil) para que Auth.js lo cree de nuevo; si no, quedaría afuera para siempre.
      const now = new Date()
      if (
        emailOwner &&
        isReplaceableOrphan(
          facts,
          {
            id: emailOwner.id,
            accounts: emailOwner._count.accounts,
            hasPassword: emailOwner.passwordHash !== null,
            role: emailOwner.role,
            createdAt: emailOwner.createdAt,
          },
          now
        )
      ) {
        // Las mismas condiciones en la escritura: si entre la lectura y acá se vinculó una cuenta, no se borra
        const { count } = await prisma.user.deleteMany({
          where: {
            id: emailOwner.id,
            accounts: { none: {} },
            passwordHash: null,
            role: { not: "ADMIN" },
            createdAt: { lte: new Date(now.getTime() - ORPHAN_GRACE_MS) },
          },
        })
        if (count === 1) facts.emailOwnerId = null
      }

      const decision = decideSignIn(facts)
      if (!decision.allowed) return signInDenialPath(decision.reason)

      // Una cuenta que quedó sin perfil por una falla vieja lo recupera acá. Si no se puede,
      // el error corta el ingreso: nadie queda con sesión y sin perfil.
      if (linkedAccount) {
        await prisma.profile.upsert({
          where: { userId: linkedAccount.userId },
          create: { userId: linkedAccount.userId },
          update: {},
          select: { id: true },
        })
      }
      return true
    },
  },
}

export const { handlers, auth, signIn, signOut } = NextAuth(config)
