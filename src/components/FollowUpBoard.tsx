'use client'

import { startTransition as inTransition, useEffect, useId, useRef, useState, useTransition, type FormEvent, type ReactNode, type RefObject } from 'react'
import { CalendarPlus, ClipboardPaste, ExternalLink, Loader2, MailCheck, MailX, MessageSquare, PenLine, PhoneCall, Undo2, X } from 'lucide-react'
import { toast } from 'sonner'
import { FollowUpDraftPanel, useFollowUpDraft } from '@/components/FollowUpDraftPanel'
import { confirmUnsavedLoss, InterviewCard, markUnsaved, type UnsavedForms } from '@/components/InterviewCard'
import { InterviewForm } from '@/components/InterviewForm'
import { ReplyPanel, usePastedReply, type JustSaved } from '@/components/ReplyPanel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { updateApplicationStatus } from '@/actions/application-actions'
import { closeWithoutReply, recordFollowUp, undoReply } from '@/actions/follow-up-actions'
import { CLOSE_AFTER_DAYS } from '@/lib/applications/followUp'
import type { FollowUpItem } from '@/lib/applications/followUpQuery'
import { followUpText, type FollowUpList, type FollowUpView } from '@/lib/applications/followUpView'
import type { PeopleData } from '@/lib/applications/interviewQuery'
import { savedReplyText } from '@/lib/applications/replyView'
import { canTransition, needsRefresh } from '@/lib/applications/transitions'
import { useClock, useHydrated } from '@/lib/useClock'
import { LIMITS, type ActionResult, type ApplicationStatusValue } from '@/lib/validation'

/** Cuántas tarjetas se ven de entrada y cuántas suma cada "Ver más". */
const PAGE_SIZE = 10

/** Lo que pudo contestar la empresa. Se ofrece solo lo que el servidor acepta desde el estado de la postulación. */
const REPLIES: { status: ApplicationStatusValue; label: string; icon: typeof X; done: string }[] = [
    { status: 'INTERVIEW', label: 'Me llamaron a entrevista', icon: PhoneCall, done: 'Anotado: tenés entrevista' },
    { status: 'REJECTED', label: 'Me rechazaron', icon: X, done: 'Anotado como rechazada' },
]

const dayFormatter = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long' })

/** Corre un cambio en el servidor. Las listas llegan con la página ya actualizada: acá no se guarda ninguna copia. */
type RunAction = (action: () => Promise<ActionResult<unknown>>, onSaved: () => void) => void

/** Lo que se perdería al sacar una tarjeta de la lista. Cada pregunta devuelve true si se puede seguir. */
interface LossGuard {
    /** El borrador del mensaje, y una entrevista o un contacto a medio cargar. */
    drafts: () => Promise<boolean>
    /** El resumen de una respuesta pegada. */
    reply: () => Promise<boolean>
}

/** Los resguardos de las tarjetas en pantalla: una respuesta pegada en otro lado también puede sacarlas de la lista. */
type LossGuards = RefObject<Map<string, LossGuard>>

/** El resguardo del aviso de lo último que se anotó: otra respuesta lo reemplaza, con la entrevista que se esté cargando. */
const NOTICE = 'notice'

/** Pregunta por lo que haya sin guardar en esa tarjeta, si está en pantalla. true si se puede seguir. */
async function confirmLossIn(guards: LossGuards, id: string, { keepsReply = false } = {}): Promise<boolean> {
    const guard = guards.current.get(id)
    return !guard || ((await guard.drafts()) && (keepsReply || (await guard.reply())))
}

/** Con una nota opcional para acordarse de qué se escribió. */
function NoteForm({ busy, onSave, onCancel }: { busy: boolean; onSave: (note: string) => void; onCancel: () => void }) {
    const [note, setNote] = useState('')
    const id = useId()

    const submit = (event: FormEvent) => {
        event.preventDefault()
        onSave(note)
    }

    return (
        <form onSubmit={submit} className="space-y-2 rounded-md border p-3 text-sm">
            <label htmlFor={id} className="block">
                Nota (opcional): a quién le escribiste o qué le dijiste
            </label>
            <Input id={id} value={note} onChange={(event) => setNote(event.target.value)} maxLength={LIMITS.followUpNote} autoFocus />
            <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={busy}>
                    {busy ? <Loader2 className="size-4 animate-spin" /> : <MailCheck className="size-4" />}
                    Anotar que ya escribí
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={busy}>
                    Cancelar
                </Button>
            </div>
        </form>
    )
}

interface FollowUpCardProps {
    item: FollowUpItem
    people: PeopleData['byApplication']
    guards: LossGuards
    onDone: () => void
    onReplySaved: (saved: JustSaved) => void
    select?: { checked: boolean; onChange: () => void }
}

function FollowUpCard({ item, people, guards, onDone, onReplySaved, select }: FollowUpCardProps) {
    const [panel, setPanel] = useState<'note' | 'reply' | null>(null)
    const [busy, startTransition] = useTransition()
    const draft = useFollowUpDraft(item, onDone)
    const reply = usePastedReply({
        fixed: item,
        // Guardar el resumen de esta tarjeta no lo pierde; el de otra, sí
        confirmLossOf: async (id) => (await confirmLossIn(guards, id, { keepsReply: id === item.id })) && confirmLossIn(guards, NOTICE),
        onDone: (saved) => {
            if (saved) {
                setPanel(null)
                onReplySaved(saved)
            }
            onDone()
        },
    })
    const titleId = useId()
    const openerRef = useRef<HTMLDivElement>(null)
    const clock = useClock()
    const unsavedForms: UnsavedForms = useRef(new Set())
    // Con la entrevista por delante no hay a quién escribirle todavía
    const isWaiting = item.state.urgency === 'WAITING'

    const confirmDraftLoss = () =>
        draft.confirmLoss({
            title: '¿Seguir sin copiar lo que editaste?',
            description: 'La postulación sale de esta lista y el borrador no se guarda: tus cambios se pierden.',
            confirmLabel: 'Seguir igual',
        })

    // Sin dependencias: las preguntas miran lo que hay escrito en este momento
    useEffect(() => {
        const all = guards.current
        all.set(item.id, { drafts: async () => (await confirmDraftLoss()) && confirmUnsavedLoss(unsavedForms), reply: reply.confirmLoss })
        return () => void all.delete(item.id)
    })

    const run: RunAction = (action, onSaved) =>
        startTransition(async () => {
            try {
                const result = await action()
                if (result.ok) onSaved()
                else toast.error(result.message)
                // Con un rechazo porque ya había cambiado, la tarjeta también se va de la lista
                if (needsRefresh(result)) onDone()
            } catch {
                toast.error('No se pudo guardar el cambio')
            }
        })

    // Cualquiera de estos cambios saca la tarjeta de la lista, y con ella el borrador
    const changeStatus = async (status: ApplicationStatusValue, onSaved: () => void) => {
        if (await confirmLossIn(guards, item.id)) run(() => updateApplicationStatus(item.id, status), onSaved)
    }

    /** Lo que contestó la empresa, sin pegar el mail. Una entrevista lo dice en el aviso, que ofrece cargar la fecha. */
    const markReply = async ({ status, done }: (typeof REPLIES)[number]) => {
        if (status !== 'INTERVIEW') return changeStatus(status, () => toast.success(done))
        if (!(await confirmLossIn(guards, NOTICE))) return
        await changeStatus(status, () =>
            onReplySaved({ applicationId: item.id, replyId: null, canUndo: false, isInterview: true, text: savedReplyText('INTERVIEW', item, false) })
        )
    }

    const saveNote = async (note: string) => {
        const confirmed = await draft.confirmLoss({
            title: '¿Anotarlo sin copiar lo que editaste?',
            description: 'Queda anotado que escribiste, pero KeyWords no guarda el texto del mensaje: tus cambios se pierden.',
            confirmLabel: 'Anotar igual',
        })
        if (confirmed && (await confirmUnsavedLoss(unsavedForms)) && (await reply.confirmLoss())) run(() => recordFollowUp(item.id, note), () => toast.success('Anotado'))
    }

    // El foco no se pierde con el formulario: vuelve a los botones de la tarjeta
    const focusOpener = (name: string) => openerRef.current?.querySelector<HTMLButtonElement>(`[data-panel="${name}"]`)?.focus()

    const closePanel = () => {
        setPanel(null)
        if (panel) focusOpener(panel)
    }

    const closeReply = async () => {
        if (await reply.close()) closePanel()
    }

    const closeDraft = async () => {
        if (await draft.close()) focusOpener('draft')
    }

    const title = (
        <span className="min-w-0 space-y-1">
            <span id={titleId} className="block break-words font-medium">
                {item.jobTitle}
            </span>
            <span className="block break-words text-sm text-muted-foreground">{item.company ?? 'Empresa sin cargar'}</span>
        </span>
    )

    return (
        <li aria-labelledby={titleId} className="space-y-3 rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
            <div className="flex items-start justify-between gap-2">
                {select ? (
                    <label className="flex min-w-0 cursor-pointer items-start gap-3">
                        <input type="checkbox" checked={select.checked} onChange={select.onChange} className="mt-1 size-4 shrink-0" />
                        {title}
                    </label>
                ) : (
                    title
                )}
                {item.state.urgency === 'URGENT' && <Badge>Urgente</Badge>}
            </div>

            <p className="text-sm">{followUpText(item.state, clock)}</p>

            {item.link && (
                <a
                    href={item.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-describedby={titleId}
                    className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                >
                    Publicación <ExternalLink className="size-3" />
                </a>
            )}

            <div ref={openerRef} className="flex flex-wrap gap-2">
                {draft.plan && (
                    <Button
                        size="sm"
                        data-panel="draft"
                        aria-describedby={titleId}
                        aria-expanded={draft.isOpen}
                        onClick={draft.isOpen ? closeDraft : draft.open}
                        disabled={busy}
                    >
                        <PenLine className="size-4" />
                        Preparar mensaje
                    </Button>
                )}
                {!isWaiting && (
                    <Button
                        size="sm"
                        variant={draft.plan || item.state.urgency === 'COLD' ? 'outline' : 'default'}
                        data-panel="note"
                        aria-describedby={titleId}
                        aria-expanded={panel === 'note'}
                        onClick={() => setPanel(panel === 'note' ? null : 'note')}
                        disabled={busy}
                    >
                        <MailCheck className="size-4" />
                        Ya escribí
                    </Button>
                )}
                <Button
                    size="sm"
                    variant="outline"
                    data-panel="reply"
                    aria-describedby={titleId}
                    aria-expanded={panel === 'reply'}
                    onClick={() => setPanel(panel === 'reply' ? null : 'reply')}
                    disabled={busy}
                >
                    <MessageSquare className="size-4" />
                    Me respondieron
                </Button>
                {!isWaiting && (
                    <Button
                        size="sm"
                        variant="ghost"
                        aria-describedby={titleId}
                        onClick={() =>
                            changeStatus('NO_RESPONSE', () =>
                                toast.success('Quedó como "Sin respuesta"', { description: 'Si te contestan más adelante, la encontrás en "Mis postulaciones".' })
                            )
                        }
                        disabled={busy}
                    >
                        <MailX className="size-4" />
                        Dar por cerrada
                    </Button>
                )}
            </div>

            {draft.isOpen && <FollowUpDraftPanel item={item} draft={draft} onClose={closeDraft} />}
            {panel === 'note' && <NoteForm busy={busy} onSave={saveNote} onCancel={closePanel} />}
            {panel === 'reply' && (
                <div role="group" aria-label="Qué te respondieron" className="space-y-4 rounded-md border p-3">
                    {!reply.found && (
                        <div className="flex flex-wrap gap-2">
                            {REPLIES.filter(({ status }) => canTransition('USER', item.status, status)).map((option) => (
                                <Button
                                    key={option.status}
                                    size="sm"
                                    variant="outline"
                                    onClick={() => markReply(option)}
                                    disabled={busy || reply.busy}
                                >
                                    <option.icon className="size-4" />
                                    {option.label}
                                </Button>
                            ))}
                        </div>
                    )}
                    <ReplyPanel reply={reply} onClose={closeReply} />
                </div>
            )}

            <InterviewCard
                application={item}
                people={people[item.id]}
                titleId={titleId}
                unsaved={unsavedForms}
                confirmMove={async () => (await confirmDraftLoss()) && reply.confirmLoss()}
                onMoved={onDone}
                onReject={() => changeStatus('REJECTED', () => toast.success('Anotado como rechazada'))}
            />
        </li>
    )
}

/** Una lista que se abre de a poco: con cientos de postulaciones no se dibujan todas juntas. */
function CardList({ list, children }: { list: FollowUpList; children: (item: FollowUpItem) => ReactNode }) {
    const [visible, setVisible] = useState(PAGE_SIZE)
    const hidden = list.items.length - visible
    const notSent = list.total - list.items.length

    return (
        <>
            <ul className="space-y-3">{list.items.slice(0, visible).map(children)}</ul>
            {hidden > 0 ? (
                <Button size="sm" variant="outline" onClick={() => setVisible(visible + PAGE_SIZE)}>
                    Ver {Math.min(hidden, PAGE_SIZE)} más
                </Button>
            ) : (
                notSent > 0 && <p className="text-sm text-muted-foreground">Hay {notSent} más: aparecen a medida que resolvés estas.</p>
            )}
        </>
    )
}

/** Las que ya no conviene escribir, plegadas. Las que llevan mucho sin movimiento se pueden cerrar juntas. */
function ColdList({ list, people, guards, onDone, onReplySaved }: { list: FollowUpList } & Pick<FollowUpCardProps, 'people' | 'guards' | 'onDone' | 'onReplySaved'>) {
    const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
    const [busy, startTransition] = useTransition()
    // Solo cuenta lo que sigue en la lista: lo que se fue por otro cambio no se manda a cerrar
    const ids = list.items.filter((item) => item.closable && checked.has(item.id)).map((item) => item.id)
    const canBulkClose = list.items.some((item) => item.closable)

    const toggle = (id: string) =>
        setChecked((current) => {
            const next = new Set(current)
            if (!next.delete(id)) next.add(id)
            return next
        })

    const closeChecked = async () => {
        const count = ids.length
        const confirmed = await confirmAction({
            title: count === 1 ? '¿Dar por cerrada 1 postulación?' : `¿Dar por cerradas ${count} postulaciones?`,
            description: 'Quedan como "Sin respuesta". Si alguna empresa contesta más adelante, la encontrás en "Mis postulaciones".',
            confirmLabel: `Cerrar ${count}`,
        })
        if (!confirmed) return
        for (const id of ids) {
            if (!(await confirmLossIn(guards, id))) return
        }
        startTransition(async () => {
            try {
                const result = await closeWithoutReply(ids)
                if (!result.ok) return void toast.error(result.message)
                const { closed, interrupted } = result.data
                if (interrupted) {
                    // Las que faltan siguen tildadas para volver a probar; las cerradas ya no están en la lista
                    toast.error(`Cerraste ${closed} de ${count}.`, { description: 'Algo falló y no se llegó a cerrar el resto. Probá de nuevo.' })
                    return onDone()
                }
                if (closed === count) toast.success(`Cerraste ${closed}.`)
                else
                    toast.message(`Cerraste ${closed} de ${count}.`, {
                        description: `Quedaron afuera ${count - closed}: cambiaron de estado o tuvieron movimiento en los últimos ${CLOSE_AFTER_DAYS} días.`,
                    })
                // Solo las que se mandaron: mientras tanto el usuario pudo tildar otras
                setChecked((current) => new Set([...current].filter((id) => !ids.includes(id))))
                onDone()
            } catch {
                toast.error('No se pudieron cerrar')
            }
        })
    }

    return (
        <details className="rounded-lg border p-4">
            <summary className="cursor-pointer text-sm font-medium">Frías ({list.total}): ya no conviene escribir</summary>
            <div className="mt-4 space-y-3">
                {canBulkClose && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <p className="text-muted-foreground">Tildá las que quieras cerrar juntas. Solo las que llevan más de {CLOSE_AFTER_DAYS} días sin movimiento.</p>
                        <Button size="sm" variant="outline" onClick={closeChecked} disabled={busy || ids.length === 0}>
                            {busy ? <Loader2 className="size-4 animate-spin" /> : <MailX className="size-4" />}
                            Cerrar las tildadas ({ids.length})
                        </Button>
                    </div>
                )}
                <CardList list={list}>
                    {(item) => (
                        <FollowUpCard
                            key={item.id}
                            item={item}
                            people={people}
                            guards={guards}
                            onDone={onDone}
                            onReplySaved={onReplySaved}
                            select={item.closable ? { checked: checked.has(item.id), onChange: () => toggle(item.id) } : undefined}
                        />
                    )}
                </CardList>
            </div>
        </details>
    )
}

/** Pegar una respuesta sin saber de cuál es: la busca entre todas las enviadas, también las cerradas sin respuesta. */
function PasteReply({ guards, onDone, onReplySaved, children }: { children: ReactNode } & Pick<FollowUpCardProps, 'guards' | 'onDone' | 'onReplySaved'>) {
    const [isOpen, setIsOpen] = useState(false)
    const openerRef = useRef<HTMLButtonElement>(null)
    const reply = usePastedReply({
        fixed: null,
        confirmLossOf: async (id) => (await confirmLossIn(guards, id)) && confirmLossIn(guards, NOTICE),
        onDone: (saved) => {
            if (saved) {
                setIsOpen(false)
                onReplySaved(saved)
            }
            onDone()
        },
    })

    const close = async () => {
        if (!(await reply.close())) return
        setIsOpen(false)
        openerRef.current?.focus()
    }

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-3">
                {children}
                <Button ref={openerRef} size="sm" variant="outline" aria-expanded={isOpen} onClick={isOpen ? close : () => setIsOpen(true)} disabled={reply.busy}>
                    <ClipboardPaste className="size-4" />
                    Pegar una respuesta
                </Button>
            </div>
            {isOpen && (
                <div role="group" aria-label="Pegar una respuesta" className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
                    <ReplyPanel reply={reply} onClose={close} autoFocus />
                </div>
            )}
        </>
    )
}

interface SavedReplyNoticeProps {
    saved: JustSaved | null
    people: PeopleData['byApplication']
    guards: LossGuards
    onClose: () => void
}

/**
 * Lo último que se anotó, con "Deshacer" y, si es una entrevista, con la opción de cargar la fecha. Va acá y no en la
 * tarjeta porque la tarjeta se va de la lista. Se queda hasta que se cierra, se recarga la página o se anota otra
 * respuesta; hasta cuándo se puede deshacer lo decide el servidor. Al cargar la entrevista se va, y con él "Deshacer":
 * si no, la entrevista quedaría en una postulación que volvió a enviada.
 */
function SavedReplyNotice({ saved, people, guards, onClose }: SavedReplyNoticeProps) {
    const [busy, startTransition] = useTransition()
    const clock = useClock()
    // Con cuál se abrió: otra respuesta llega con el formulario cerrado
    const [loadingFor, setLoadingFor] = useState<JustSaved | null>(null)
    const openerRef = useRef<HTMLButtonElement>(null)
    const unsavedForms: UnsavedForms = useRef(new Set())
    const isLoading = saved !== null && loadingFor === saved

    useEffect(() => {
        const all = guards.current
        all.set(NOTICE, { drafts: () => confirmUnsavedLoss(unsavedForms), reply: async () => true })
        return () => void all.delete(NOTICE)
    }, [guards])

    const close = async () => {
        if (await confirmUnsavedLoss(unsavedForms)) onClose()
    }

    const undo = async ({ applicationId, replyId }: JustSaved) => {
        // Si la tarjeta sigue en la lista, deshacer la puede sacar con lo que tenga escrito
        if (!replyId || !(await confirmUnsavedLoss(unsavedForms)) || !(await confirmLossIn(guards, applicationId))) return
        startTransition(async () => {
            try {
                const result = await undoReply(applicationId, replyId)
                if (result.ok) toast.success('Deshecho: quedó como estaba')
                else toast.error(result.message)
                // Después de borrar la entrevista se puede deshacer: el aviso la espera
                if (result.ok || result.code !== 'INTERVIEW_LOADED') onClose()
            } catch {
                toast.error('No se pudo deshacer. Probá de nuevo.')
            }
        })
    }

    const cancelLoading = () => {
        setLoadingFor(null)
        openerRef.current?.focus()
    }

    return (
        <>
            {/* La región está siempre: un lector de pantalla solo lee lo que cambia adentro */}
            <div role="status" className="empty:sr-only">
                {saved && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 text-sm text-card-foreground">
                        <p className="min-w-0 flex-1 basis-48 break-words">{saved.text}</p>
                        <div className="flex flex-wrap gap-2">
                            {saved.isInterview && clock && (
                                <Button ref={openerRef} size="sm" aria-expanded={isLoading} onClick={() => setLoadingFor(saved)} disabled={busy || isLoading}>
                                    <CalendarPlus className="size-4" />
                                    Cargar la fecha
                                </Button>
                            )}
                            {saved.canUndo && (
                                <Button size="sm" variant="outline" onClick={() => undo(saved)} disabled={busy}>
                                    {busy ? <Loader2 className="size-4 animate-spin" /> : <Undo2 className="size-4" />}
                                    Deshacer
                                </Button>
                            )}
                            <Button size="sm" variant="ghost" aria-label="Cerrar el aviso" onClick={close} disabled={busy}>
                                <X className="size-4" />
                            </Button>
                        </div>
                    </div>
                )}
            </div>
            {isLoading && clock && (
                <InterviewForm
                    applicationId={saved.applicationId}
                    interviews={people[saved.applicationId]?.interviews ?? []}
                    edited={null}
                    clock={clock}
                    onDirtyChange={(isDirty) => markUnsaved(unsavedForms, 'interview', isDirty)}
                    confirmMove={() => confirmLossIn(guards, saved.applicationId)}
                    onSaved={onClose}
                    onStale={onClose}
                    onCancel={cancelLoading}
                />
            )}
        </>
    )
}

/**
 * "Para seguir": las enviadas a las que hoy conviene escribirles. Muestra lo que manda la página, sin copia propia:
 * cada acción la vuelve a pedir, y así esta sección y la cola de abajo siempre dicen lo mismo.
 */
export function FollowUpBoard({ view, people, canPasteReply }: { view: FollowUpView; people: PeopleData['byApplication']; canPasteReply: boolean }) {
    const { today, interviews, waiting, cold } = view
    const hydrated = useHydrated()
    const agendaId = useId()
    const headingId = useId()
    const headingRef = useRef<HTMLHeadingElement>(null)
    const guards: LossGuards = useRef(new Map())
    const [saved, setSaved] = useState<JustSaved | null>(null)
    // La tarjeta resuelta desaparece con el foco adentro: pasa al título, que además dice cuántas quedan. Va en una
    // transición para que se aplique junto con la lista nueva: antes, el lector de pantalla leía el número viejo
    const [resolved, setResolved] = useState(0)
    const focusHeading = () => inTransition(() => setResolved((count) => count + 1))
    useEffect(() => {
        if (resolved > 0) headingRef.current?.focus()
    }, [resolved])

    const closeNotice = () => {
        setSaved(null)
        focusHeading()
    }

    const header = (
        <div className="min-w-0 space-y-1">
            <h2 id={headingId} ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
                Para seguir ({today.total})
            </h2>
            <p className="text-sm text-muted-foreground">
                Postulaciones enviadas a las que hoy conviene escribirles. El mensaje lo mandás vos: acá queda anotado.
            </p>
        </div>
    )

    return (
        <section aria-labelledby={headingId} className="space-y-4">
            {canPasteReply ? (
                <PasteReply guards={guards} onDone={focusHeading} onReplySaved={setSaved}>
                    {header}
                </PasteReply>
            ) : (
                header
            )}

            <SavedReplyNotice saved={saved} people={people} guards={guards} onClose={closeNotice} />

            {today.total === 0 ? (
                <p className="text-sm">Nada para seguir hoy.</p>
            ) : (
                <CardList list={today}>
                    {(item) => <FollowUpCard key={item.id} item={item} people={people} guards={guards} onDone={focusHeading} onReplySaved={setSaved} />}
                </CardList>
            )}

            {interviews.total > 0 && (
                <section aria-labelledby={agendaId} className="space-y-3">
                    <h3 id={agendaId} className="font-semibold">Entrevistas en agenda ({interviews.total})</h3>
                    <CardList list={interviews}>
                        {(item) => <FollowUpCard key={item.id} item={item} people={people} guards={guards} onDone={focusHeading} onReplySaved={setSaved} />}
                    </CardList>
                </section>
            )}

            {waiting.count > 0 && (
                <p className="text-sm text-muted-foreground">
                    {waiting.count === 1 ? '1 más espera su momento.' : `${waiting.count} más esperan su momento.`}
                    {hydrated && waiting.nextDueAt && ` La próxima, el ${dayFormatter.format(new Date(waiting.nextDueAt))}.`}
                </p>
            )}

            {cold.total > 0 && <ColdList list={cold} people={people} guards={guards} onDone={focusHeading} onReplySaved={setSaved} />}
        </section>
    )
}
