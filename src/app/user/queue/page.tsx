import type { Metadata } from "next";
import Link from "next/link";
import { canPasteReply, getFollowUps } from "@/actions/follow-up-actions";
import { getJobSearchSettings } from "@/actions/job-search-actions";
import { getQueue } from "@/actions/queue-actions";
import { FollowUpBoard } from "@/components/FollowUpBoard";
import { JobSearchPanel } from "@/components/JobSearchPanel";
import { QueueBoard } from "@/components/QueueBoard";
import { groupFollowUps } from "@/lib/applications/followUpView";
import { isSentStatus } from "@/lib/applications/transitions";

export const metadata: Metadata = { title: "Cola de postulaciones" };

// "Buscar ahora" consulta varios portales: necesita más que el tiempo por defecto
export const maxDuration = 120;

export default async function QueuePage() {
    const [queue, searchSettings, followUps, canPaste] = await Promise.all([getQueue(), getJobSearchSettings(), getFollowUps(), canPasteReply()]);
    // Sin ninguna enviada la sección no tiene sentido; con todas ya respondidas dice que no hay nada para seguir
    const hasSent = followUps.length > 0 || canPaste || queue.submitted.some((item) => isSentStatus(item.status));

    return (
        <div className="container mx-auto max-w-4xl space-y-8 px-4 py-8">
            <div className="space-y-3">
                <h1 className="text-3xl font-semibold sm:text-4xl">Cola de postulaciones</h1>
                <p className="text-muted-foreground">
                    Aprobá las ofertas a las que querés postularte. Después decile a Claude Code &quot;postulá mi cola&quot;:
                    completa cada formulario, te pide confirmación antes de enviar y deja acá lo que respondió.
                </p>
                <p className="text-sm">
                    <Link href="/user/templates" className="font-medium text-primary underline-offset-4 hover:underline">
                        Respuestas tipo, cartas y video
                    </Link>
                    {" · "}
                    <Link href="/user/connect" className="font-medium text-primary underline-offset-4 hover:underline">
                        Conectar Claude Code
                    </Link>
                    {" · "}
                    <Link href="/user/stats" className="font-medium text-primary underline-offset-4 hover:underline">
                        Portales y resultados
                    </Link>
                </p>
            </div>
            <JobSearchPanel initial={searchSettings} />
            {hasSent && <FollowUpBoard view={groupFollowUps(followUps)} canPasteReply={canPaste} />}
            <QueueBoard initial={queue} />
        </div>
    );
}
