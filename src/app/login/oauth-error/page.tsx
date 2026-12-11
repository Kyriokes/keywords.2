import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { firstParam } from "@/lib/auth/callbackUrl";
import { signInErrorMessage } from "@/lib/auth/signInMessages";
import type { SignInDenial } from "@/lib/auth/signInPolicy";
import { DEFAULT_LOGIN_REDIRECT } from "@/routes.config";

export const metadata: Metadata = { title: "No se pudo iniciar sesión", robots: { index: false, follow: false } };

type OAuthErrorPageProps = {
  searchParams: Promise<{ reason?: string | string[] }>;
};

const SESSION_ACTIVE: SignInDenial = "oauth_session_active";

export default async function OAuthErrorPage({ searchParams }: OAuthErrorPageProps) {
  const reason = firstParam((await searchParams).reason);
  const { title, description } = signInErrorMessage(reason);

  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-200px)] p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto bg-destructive/10 p-3 rounded-full w-fit mb-4">
            <AlertTriangle className="w-6 h-6 text-destructive" />
          </div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {reason === SESSION_ACTIVE ? (
            <>
              {/* Con la sesión abierta, entrar de nuevo volvería a fallar: primero hay que cerrarla */}
              <form
                action={async () => {
                  "use server";
                  const { signOut } = await import("@/auth");
                  await signOut({ redirectTo: "/login" });
                }}
              >
                <Button type="submit" className="w-full">
                  Cerrar sesión
                </Button>
              </form>
              <Button asChild variant="outline" className="w-full">
                <Link href={DEFAULT_LOGIN_REDIRECT}>Volver a mi panel</Link>
              </Button>
            </>
          ) : (
            <>
              <Button asChild className="w-full">
                <Link href="/login">Volver al login</Link>
              </Button>
              <form
                action={async () => {
                  "use server";
                  const { signIn } = await import("@/auth");
                  await signIn("google", { redirectTo: DEFAULT_LOGIN_REDIRECT });
                }}
              >
                <Button type="submit" variant="outline" className="w-full">
                  Continuar con Google
                </Button>
              </form>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
