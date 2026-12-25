'use client'

import { startTransition as inTransition, useEffect, useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { CalendarPlus, ClipboardPaste, ExternalLink, Loader2, MailCheck, MailX, MessageSquare, PenLine, PhoneCall, Undo2, X } from 'lucide-react'
import { toast } from 'sonner'
import { FollowUpDraftPanel, useFollowUpDraft } from '@/components/FollowUpDraftPanel'
import { InterviewCard } from '@/components/InterviewCard'
import { InterviewForm } from '@/components/InterviewForm'
import { useUnsaved, useUnsavedWork } from '@/components/QueueWorkspace'
import { ReplyPanel, usePastedReply, type JustSaved } from '@/components/ReplyPanel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { updateApplicationStatus } from '@/actions/application-actions'
import { closeWithoutReply, recordFollowUp, undoReply } from '@/actions/follow-up-actions'
import { CLOSE_AFTER_DAYS } from '@/lib/applications/followUp'
import type { FollowUpItem } from '@/lib/applications/followUpQuery'
import { canNoteFollowUp, followUpText, type FollowUpList, type FollowUpView } from '@/lib/applications/followUpView'
import type { PeopleData } from '@/lib/applications/interviewQuery'
import { candidateName, savedReplyText } from '@/lib/applications/replyView'
import { canTransition, needsRefresh } from '@/lib/applications/transitions'
import type { FinishAction, LossScope, UnsavedOwner } from '@/lib/unsavedWork'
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
type RunAction = (action: () => Promise<ActionResult<unknown>>, onSaved: () => void, finish: FinishAction) => void

interface NoteFormProps {
    note: string
    onChange: (note: string) => void
    busy: boolean
    onSave: () => void
    onCancel: () => void
}

/** Con una nota opcional para acordarse de qué se escribió. */
function NoteForm({ note, onChange, busy, onSave, onCancel }: NoteFormProps) {
    const id = useId()

    const submit = (event: FormEvent) => {
        event.preventDefault()
        onSave()
    }

    return (
        <form onSubmit={submit} className="space-y-2 rounded-md border p-3 text-sm">
            <label htmlFor={id} className="block">
                Nota (opcional): a quién le escribiste o qué le dijiste
            </label>
            <Input id={id} value={note} onChange={(event) => onChange(event.target.value)} maxLength={LIMITS.followUpNote} readOnly={busy} autoFocus />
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
    onDone: () => void
    onReplySaved: (saved: JustSaved) => void
    select?: { checked: boolean; onChange: () => void }
}

function FollowUpCard({ item, people, onDone, onReplySaved, select }: FollowUpCardProps) {
    const [panel, setPanel] = useState<'note' | 'reply' | null>(null)
    const [busy, startTransition] = useTransition()
    const unsaved = useUnsaved()
    const owner: UnsavedOwner = { place: 'follow-up', applicationId: item.id, name: candidateName(item) }
    const draft = useFollowUpDraft(item, owner, onDone)
    // Vive acá y no en el formulario: cambiar de panel no la pierde
    const [note, setNote] = useState('')
    const noteKey = useUnsavedWork(note.trim() ? { ...owner, kind: 'note', text: note } : null)
    const reply = usePastedReply({
        fixed: item,
        owner,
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
    const isWaiting = item.state.urgency === 'WAITING'

    const here = { place: 'follow-up', applicationIds: [item.id] } as const

    const run: RunAction = (action, onSaved, finish) =>
        startTransition(async () => {
            let isDone = false
            try {
                const result = await action()
                isDone = result.ok
                if (result.ok) onSaved()
                else toast.error(result.message)
                // Con un rechazo porque ya había cambiado, la tarjeta también se va de la lista
                if (needsRefresh(result)) onDone()
            } catch {
                toast.error('No se pudo guardar el cambio')
            } finally {
                finish(isDone)
            }
        })

    // Cualquiera de estos cambios saca la tarjeta de la lista, y con ella lo que tenga escrito
    const changeStatus = async (status: ApplicationStatusValue, onSaved: () => void, scopes: readonly LossScope[] = [here]) => {
        const release = await unsaved.confirmLoss(scopes)
        if (release) run(() => updateApplicationStatus(item.id, status), onSaved, release)
    }

    /** Lo que contestó la empresa, sin pegar el mail. Una entrevista lo dice en el aviso, que ofrece cargar la fecha. */
    const markReply = async ({ status, done }: (typeof REPLIES)[number]) => {
        if (status !== 'INTERVIEW') return changeStatus(status, () => toast.success(done))
        const showNotice = () =>
            onReplySaved({ applicationId: item.id, replyId: null, canUndo: false, isInterview: true, text: savedReplyText('INTERVIEW', item) })
        // Ese aviso reemplaza al anterior
        await changeStatus(status, showNotice, [here, { place: 'notice' }])
    }

    const saveNote = async () => {
        const draftQuestion = {
            title: '¿Anotarlo sin copiar lo que editaste?',
            description: 'Queda anotado que escribiste, pero KeyWords no guarda el texto del mensaje: tus cambios se pierden.',
            confirmLabel: 'Anotar igual',
        }
        const release = await unsaved.confirmLoss([here], { except: noteKey, questions: { draft: draftQuestion } })
        if (!release) return
        const finish = unsaved.saving(noteKey)
        run(
            () => recordFollowUp(item.id, note),
            () => {
                toast.success('Anotado')
                setNote('')
            },
            (isDone) => {
                finish(isDone)
                release(isDone)
            }
        )
    }

    // El foco no se pierde con el formulario: vuelve a los botones de la tarjeta
    const focusOpener = (name: string) => openerRef.current?.querySelector<HTMLButtonElement>(`[data-panel="${name}"]`)?.focus()

    const closePanel = () => {
        setPanel(null)
        if (panel) focusOpener(panel)
    }

    const cancelNote = () => {
        setNote('')
        closePanel()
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
                {canNoteFollowUp(item.state, clock?.now) && (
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
            {panel === 'note' && <NoteForm note={note} onChange={setNote} busy={busy} onSave={saveNote} onCancel={cancelNote} />}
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
                owner={owner}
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
function ColdList({ list, people, onDone, onReplySaved }: { list: FollowUpList } & Pick<FollowUpCardProps, 'people' | 'onDone' | 'onReplySaved'>) {
    const unsaved = useUnsaved()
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
        const release = confirmed && (await unsaved.confirmLoss([{ place: 'follow-up', applicationIds: ids }]))
        if (!release) return
        startTransition(async () => {
            let isDone = false
            try {
                const result = await closeWithoutReply(ids)
                isDone = result.ok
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
            } finally {
                release(isDone)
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

const PASTED: UnsavedOwner = { place: 'other', applicationId: null, name: null }

/** Pegar una respuesta sin saber de cuál es: la busca entre todas las enviadas, también las cerradas sin respuesta. */
function PasteReply({ onDone, onReplySaved, children }: { children: ReactNode } & Pick<FollowUpCardProps, 'onDone' | 'onReplySaved'>) {
    const [isOpen, setIsOpen] = useState(false)
    const openerRef = useRef<HTMLButtonElement>(null)
    const reply = usePastedReply({
        fixed: null,
        owner: PASTED,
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
    onClose: () => void
}

/**
 * Lo último que se anotó, con "Deshacer" y, si es una entrevista, con la opción de cargar la fecha. Va acá y no en la
 * tarjeta porque la tarjeta se va de la lista. Se queda hasta que se cierra, se recarga la página o se anota otra
 * respuesta; hasta cuándo se puede deshacer lo decide el servidor. Al cargar la entrevista se va, y con él "Deshacer":
 * si no, la entrevista quedaría en una postulación que volvió a enviada.
 */
function SavedReplyNotice({ saved, people, onClose }: SavedReplyNoticeProps) {
    const [busy, startTransition] = useTransition()
    const clock = useClock()
    // Con cuál se abrió: otra respuesta llega con el formulario cerrado
    const [loadingFor, setLoadingFor] = useState<JustSaved | null>(null)
    const openerRef = useRef<HTMLButtonElement>(null)
    const unsaved = useUnsaved()
    const isLoading = saved !== null && loadingFor === saved

    const close = async () => {
        const release = await unsaved.confirmLoss([{ place: 'notice' }])
        if (!release) return
        onClose()
        release(true)
    }

    const undo = async ({ applicationId, replyId }: JustSaved) => {
        // Si la tarjeta sigue en la lista, deshacer la puede sacar con lo que tenga escrito
        const release = replyId && (await unsaved.confirmLoss([{ place: 'notice' }, { place: 'follow-up', applicationIds: [applicationId] }]))
        if (!release) return
        startTransition(async () => {
            let isDone = false
            try {
                const result = await undoReply(applicationId, replyId)
                isDone = result.ok
                if (result.ok) toast.success('Deshecho: quedó como estaba')
                else toast.error(result.message)
                // Después de borrar la entrevista se puede deshacer: el aviso la espera
                if (result.ok || result.code !== 'INTERVIEW_LOADED') onClose()
            } catch {
                toast.error('No se pudo deshacer. Probá de nuevo.')
            } finally {
                release(isDone)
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
                    owner={{ place: 'notice', applicationId: saved.applicationId, name: null }}
                    interviews={people[saved.applicationId]?.interviews ?? []}
                    edited={null}
                    clock={clock}
                    onSaved={onClose}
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
    const { today, replied, interviews, waiting, cold } = view
    const hydrated = useHydrated()
    const repliedId = useId()
    const agendaId = useId()
    const headingId = useId()
    const headingRef = useRef<HTMLHeadingElement>(null)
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
                <PasteReply onDone={focusHeading} onReplySaved={setSaved}>
                    {header}
                </PasteReply>
            ) : (
                header
            )}

            <SavedReplyNotice saved={saved} people={people} onClose={closeNotice} />

            {today.total === 0 ? (
                <p className="text-sm">Nada para seguir hoy.</p>
            ) : (
                <CardList list={today}>
                    {(item) => <FollowUpCard key={item.id} item={item} people={people} onDone={focusHeading} onReplySaved={setSaved} />}
                </CardList>
            )}

            {replied.total > 0 && (
                <section aria-labelledby={repliedId} className="space-y-3">
                    <h3 id={repliedId} className="font-semibold">Recién te respondieron ({replied.total})</h3>
                    <CardList list={replied}>
                        {(item) => <FollowUpCard key={item.id} item={item} people={people} onDone={focusHeading} onReplySaved={setSaved} />}
                    </CardList>
                </section>
            )}

            {interviews.total > 0 && (
                <section aria-labelledby={agendaId} className="space-y-3">
                    <h3 id={agendaId} className="font-semibold">Entrevistas en agenda ({interviews.total})</h3>
                    <CardList list={interviews}>
                        {(item) => <FollowUpCard key={item.id} item={item} people={people} onDone={focusHeading} onReplySaved={setSaved} />}
                    </CardList>
                </section>
            )}

            {waiting.count > 0 && (
                <p className="text-sm text-muted-foreground">
                    {waiting.count === 1 ? '1 más espera su momento.' : `${waiting.count} más esperan su momento.`}
                    {hydrated && waiting.nextDueAt && ` La próxima, el ${dayFormatter.format(new Date(waiting.nextDueAt))}.`}
                </p>
            )}

            {cold.total > 0 && <ColdList list={cold} people={people} onDone={focusHeading} onReplySaved={setSaved} />}
        </section>
    )
}
