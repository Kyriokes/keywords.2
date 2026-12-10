
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { firstParam, safeCallbackUrl } from "@/lib/auth/callbackUrl";
import { signInErrorMessage } from "@/lib/auth/signInMessages";
import { Lock } from "lucide-react";

// Una página con un botón no aporta en un buscador; los links que salen de acá sí se siguen
export const metadata: Metadata = { title: "Iniciar sesión", robots: { index: false, follow: true } };

type LoginPageProps = {
  searchParams: Promise<{ callbackUrl?: string | string[]; error?: string | string[] }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  // El proxy manda acá con la ruta a la que iba el usuario; solo se respeta si es de este sitio
  const redirectTo = safeCallbackUrl(params.callbackUrl);

  // Con una sesión abierta no se ofrece entrar de nuevo: otra cuenta se sumaría a este usuario
  const session = await auth();
  if (session?.user?.id) redirect(redirectTo);

  // Auth.js vuelve acá con ?error=<código> cuando el ingreso falla
  const errorCode = firstParam(params.error);
  const error = errorCode ? signInErrorMessage(errorCode) : null;

  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-200px)] p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto bg-primary/10 p-3 rounded-full w-fit mb-4">
            <Lock className="w-6 h-6 text-primary" />
          </div>
          <CardTitle>Iniciar sesión</CardTitle>
          <CardDescription>
            Entrá con tu cuenta de Google para continuar.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm">
              <p className="font-medium text-destructive">{error.title}</p>
              <p className="mt-1 text-muted-foreground">{error.description}</p>
            </div>
          )}
          <form
            action={async () => {
              "use server";
              // La acción es un endpoint público: el destino se vuelve a validar acá
              await signIn("google", { redirectTo: safeCallbackUrl(redirectTo) });
            }}
          >
            <Button type="submit" className="w-full">
              Continuar con Google
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
