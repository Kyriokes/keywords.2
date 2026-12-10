import { UserRole } from "@prisma/client"
import type { DefaultSession } from "next-auth"
// Sin importar el módulo, la declaración de abajo lo reemplazaría en vez de ampliarlo
import type {} from "next-auth/jwt"

declare module "next-auth" {
  /**
   * Returned by `auth`, `useSession`, `getSession` and received as a prop on the `SessionProvider` React Context
   */
  interface Session {
    user: {
      /** The user's role. */
      role: UserRole
    } & DefaultSession["user"]
  }

  interface User {
    role?: UserRole
  }
}

declare module "next-auth/jwt" {
  /** Returned by the `jwt` callback and `auth`, when using JWT sessions */
  interface JWT {
    /** The user's role. */
    role: UserRole
    /** Id del usuario en la base (igual a `sub`). */
    id?: string
    /** Cuándo se leyó el rol de la base por última vez (ms). */
    roleCheckedAt?: number
  }
}
