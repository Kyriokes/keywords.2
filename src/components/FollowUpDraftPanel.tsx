'use client'

import { useId, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { Copy, Loader2, Mail, Sparkles, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { useUnsavedWork } from '@/components/QueueWorkspace'
import { Button } from '@/components/ui/button'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { draftFollowUp } from '@/actions/follow-up-actions'
import { DRAFT_LIMITS, editableWarnings, followUpMailto, followUpPlan, type FollowUpDraft, type FollowUpKind } from '@/lib/applications/followUpDraft'
import type { WrittenFollowUp } from '@/lib/applications/followUpMessage'
import type { FollowUpItem } from '@/lib/applications/followUpQuery'
import type { UnsavedOwner } from '@/lib/unsavedWork'
import { needsRefresh } from '@/lib/applications/transitions'

const TITLES: Record<FollowUpKind, string> = {
    FIRST: 'Primer mensaje',
    SECOND: 'Segundo mensaje',
    THANKS: 'Agradecimiento por la entrevista',
}
const FIELD_COPIED: Record<keyof FollowUpDraft, string> = { subject: 'Asunto copiado', body: 'Mensaje copiado' }
const EMPTY: FollowUpDraft = { subject: '', body: '' }
/** Errores en los que volver a probar enseguida da lo mismo. */
const NO_RETRY = ['NO_CV', 'LIMIT_REACHED']

/**
 * El borrador de una postulación. Vive en la pantalla: no se guarda en ningún lado, y copiarlo no anota el
 * seguimiento. Cerrado queda en memoria, así volver a abrirlo no gasta otro pedido a la IA. `onStale` corre si la
 * postulación ya no estaba como la veía el usuario.
 */
export function useFollowUpDraft(item: FollowUpItem, owner: UnsavedOwner, onStale: () => void) {
    const plan = followUpPlan(item.state)
    const [isOpen, setIsOpen] = useState(false)
    const [generated, setGenerated] = useState<WrittenFollowUp | null>(null)
    const [text, setText] = useState(EMPTY)
    // Lo último que escribió la IA o que el usuario copió: lo que se aparta de esto se perdería al cerrar
    const [kept, setKept] = useState(EMPTY)
    const [copied, setCopied] = useState(false)
    const [error, setError] = useState<{ code: string; message: string } | null>(null)
    const [busy, startTransition] = useTransition()
    const isDirty = text.subject !== kept.subject || text.body !== kept.body

    useUnsavedWork(isDirty ? { ...owner, kind: 'draft', text: `${text.subject}\n\n${text.body}` } : null)

    /** true si se puede seguir: no hay cambios sin copiar, o el usuario acepta perderlos. */
    const confirmLoss = async (question: { title: string; description: string; confirmLabel: string }) =>
        !isDirty || (await confirmAction({ ...question, destructive: true }))

    const generate = async () => {
        if (busy) return
        const confirmed = await confirmLoss({
            title: '¿Reemplazar lo que editaste?',
            description: 'La IA escribe un mensaje nuevo y tus cambios se pierden.',
            confirmLabel: 'Reemplazar',
        })
        if (!confirmed) return
        setError(null)
        startTransition(async () => {
            try {
                const result = await draftFollowUp(item.id, Intl.DateTimeFormat().resolvedOptions().timeZone)
                if (result.ok) {
                    const { subject, body } = result.data
                    setGenerated(result.data)
                    setText({ subject, body })
                    setKept({ subject, body })
                    setCopied(false)
                } else if (needsRefresh(result)) {
                    toast.error(result.message)
                    setIsOpen(false)
                    onStale()
                } else setError(result)
            } catch {
                setError({ code: 'UNKNOWN', message: 'No se pudo preparar el mensaje.' })
            }
        })
    }

    const open = () => {
        setIsOpen(true)
        if (!busy && generated?.kind !== plan?.kind) void generate()
    }

    /** true si se cerró: con cambios sin copiar, primero pregunta. */
    const close = async () => {
        const confirmed = await confirmLoss({
            title: '¿Cerrar sin copiar lo que editaste?',
            description: 'El borrador no se guarda: tus cambios se pierden.',
            confirmLabel: 'Cerrar igual',
        })
        if (!confirmed) return false
        setText(kept)
        setIsOpen(false)
        return true
    }

    /** El usuario se lo llevó: ya no se pierde al cerrar. */
    const markTaken = (taken: Partial<FollowUpDraft>) => {
        setKept((current) => ({ ...current, ...taken }))
        setCopied(true)
    }

    const copy = async (field: keyof FollowUpDraft) => {
        const value = text[field]
        try {
            await navigator.clipboard.writeText(value)
            markTaken({ [field]: value })
            toast.success(FIELD_COPIED[field])
        } catch {
            toast.error('No se pudo copiar, seleccioná el texto a mano')
        }
    }

    const edit = (field: keyof FollowUpDraft, value: string) => setText((current) => ({ ...current, [field]: value }))

    return { plan, isOpen, open, close, generate, generated, text, edit, copy, markTaken, copied, error, busy }
}

function Warnings({ title, items }: { title: string; items: string[] }) {
    if (items.length === 0) return null
    return (
        <div className="flex gap-2 rounded bg-yellow-500/10 p-2 text-yellow-600">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0">
                <p className="font-medium">{title}</p>
                <ul className="list-disc pl-4">
                    {items.map((item) => (
                        <li key={item} className="break-words">{item}</li>
                    ))}
                </ul>
            </div>
        </div>
    )
}

/** El borrador para editar y copiar. No hay botón para enviarlo: lo manda el usuario desde su mail. */
export function FollowUpDraftPanel({ item, draft, onClose }: { item: FollowUpItem; draft: ReturnType<typeof useFollowUpDraft>; onClose: () => void }) {
    const { generated, text, busy, copied, error } = draft
    const subjectId = useId()
    const bodyId = useId()
    const panelRef = useRef<HTMLDivElement>(null)
    const kind = generated?.kind ?? draft.plan?.kind ?? 'FIRST'
    const editable = generated ? editableWarnings(text, item.jobTitle) : []
    const isEdited = generated !== null && (text.subject !== generated.subject || text.body !== generated.body)

    const retry = () => {
        // El botón desaparece mientras se escribe: el foco queda en el panel, que sigue ahí
        panelRef.current?.focus()
        void draft.generate()
    }

    return (
        <div ref={panelRef} tabIndex={-1} role="group" aria-label={TITLES[kind]} className="space-y-3 rounded-md border p-3 text-sm outline-none">
            <div className="space-y-1">
                <p className="font-medium">{TITLES[kind]}</p>
                <p className="text-muted-foreground">
                    {/* Con la fecha cargada ya se sabe que fue */}
                    {kind === 'THANKS' && item.state.interviewAt === null && 'Usalo recién cuando hayas tenido la entrevista. '}
                    Es un borrador: revisalo y mandalo vos. KeyWords no lo envía ni lo guarda.
                </p>
            </div>

            <div role="status">
                {busy && (
                    <p className="flex items-center gap-2">
                        <Loader2 className="size-4 shrink-0 animate-spin" />
                        Escribiendo el mensaje. Puede tardar un minuto.
                    </p>
                )}
                {!busy && generated && !copied && !error && <span className="sr-only">Borrador listo.{generated.warnings.length > 0 && ' Hay avisos sobre lo que escribió la IA.'}</span>}
            </div>
            {/* Los avisos llevan números que cambian con cada palabra: acá se anuncia solo cuando aparece o se va uno */}
            <div role="status" className="sr-only">
                {!busy && editable.length > 0 && `Para revisar: el mensaje ${editable.map(({ about }) => about).join(', ')}.`}
                {!busy && editable.length === 0 && isEdited && 'Nada para revisar en lo que editaste.'}
            </div>

            {error && !busy && (
                <div role="alert" className="flex flex-wrap items-center gap-2">
                    <p className="text-destructive">{error.message}</p>
                    {error.code === 'NO_CV' && (
                        <Link href="/user/profile" className="font-medium text-primary underline-offset-4 hover:underline">
                            Cargalo en Mi perfil
                        </Link>
                    )}
                    {!NO_RETRY.includes(error.code) && !generated && (
                        <Button size="sm" variant="outline" onClick={retry}>
                            Reintentar
                        </Button>
                    )}
                </div>
            )}

            {generated && (
                <>
                    <div className="space-y-2">
                        <Warnings title="Antes de mandarlo:" items={editable.map((warning) => warning.text)} />
                        <Warnings title="En el texto que escribió la IA (no se vuelve a revisar si lo editás):" items={generated.warnings} />
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor={subjectId}>Asunto</Label>
                        <div className="flex flex-col items-start gap-2 sm:flex-row">
                            <Input
                                id={subjectId}
                                value={text.subject}
                                onChange={(event) => draft.edit('subject', event.target.value)}
                                maxLength={DRAFT_LIMITS.subject}
                                readOnly={busy}
                            />
                            <Button variant="outline" onClick={() => draft.copy('subject')} disabled={busy || !text.subject.trim()} aria-label="Copiar asunto">
                                <Copy className="size-4" />
                                Copiar
                            </Button>
                        </div>
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor={bodyId}>Mensaje</Label>
                        <Textarea
                            id={bodyId}
                            value={text.body}
                            onChange={(event) => draft.edit('body', event.target.value)}
                            maxLength={DRAFT_LIMITS.body}
                            readOnly={busy}
                            className="min-h-56"
                        />
                        {item.contactEmail && <p className="break-words text-muted-foreground">&quot;Abrir en mi mail&quot; lo dirige a {item.contactEmail}.</p>}
                        <div className="flex flex-wrap gap-2">
                            <Button size="sm" onClick={() => draft.copy('body')} disabled={busy || !text.body.trim()} aria-label="Copiar mensaje">
                                <Copy className="size-4" />
                                Copiar
                            </Button>
                            {item.contactEmail && (
                                <Button size="sm" variant="outline" asChild>
                                    <a href={followUpMailto(item.contactEmail, text)} onClick={() => draft.markTaken(text)}>
                                        <Mail className="size-4" />
                                        Abrir en mi mail
                                    </a>
                                </Button>
                            )}
                            {/* Sin `disabled`: el botón perdería el foco mientras se escribe */}
                            <Button size="sm" variant="outline" onClick={draft.generate} aria-disabled={busy} className="aria-disabled:opacity-50">
                                <Sparkles className="size-4" />
                                Escribir otro
                            </Button>
                        </div>
                    </div>
                </>
            )}

            <div role="status">{copied && <p>Cuando lo hayas mandado, tocá &quot;Ya escribí&quot; para que quede anotado.</p>}</div>

            <Button size="sm" variant="ghost" onClick={onClose}>
                Cerrar borrador
            </Button>
        </div>
    )
}
