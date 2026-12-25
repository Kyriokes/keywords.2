'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Check, CheckCheck, ExternalLink, Loader2, MailX, PhoneCall, RotateCcw, Send, Sparkles, TriangleAlert, X } from 'lucide-react'
import { toast } from 'sonner'
import { OutdatedNotice, useEditedCopy } from '@/components/EditedCopy'
import { InterviewCard } from '@/components/InterviewCard'
import { useUnsaved, useUnsavedWork } from '@/components/QueueWorkspace'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { updateApplicationStatus } from '@/actions/application-actions'
import {
    approveQueueByScore,
    generateApplicationCoverLetter,
    getQueue,
    reviewApplicationCoverLetter,
    saveApplicationCoverLetter,
    skipApplication,
    type QueueData,
    type QueueItem,
} from '@/actions/queue-actions'
import { bulkApprovalDescription, selectBulkApproval } from '@/lib/applications/bulkSelection'
import { edit, markSaved, startEdit } from '@/lib/editedCopy'
import { SKIP_REASONS, SKIP_REASON_LABELS, isSkipReason, type SkipReason } from '@/lib/applications/skipReasons'
import { approvalNote } from '@/lib/applications/status'
import type { PeopleData } from '@/lib/applications/interviewQuery'
import { canTransition, isSentStatus } from '@/lib/applications/transitions'
import { candidateName } from '@/lib/applications/replyView'
import type { GuardKind } from '@/lib/ingest/postingGuard'
import { LEARNED_LABELS } from '@/lib/preferences/kinds'
import type { UnsavedOwner } from '@/lib/unsavedWork'
import type { ApplicationStatusValue } from '@/lib/validation'

const APPLY_MODE_LABELS: Record<string, string> = {
    EXTERNAL_FORM: 'La completa Claude',
    EASY_APPLY_MANUAL: 'Easy Apply: la enviás vos',
    UNSUPPORTED: 'Manual',
}

/** Lo que dice la tarjeta de lo que se encontró en la publicación. */
const POSTING_WARNINGS: Partial<Record<GuardKind, string>> = {
    INSTRUCTION: 'Este aviso trae texto dirigido a una IA. Leelo antes de seguir.',
    HIDDEN_HTML: 'Este aviso traía escondido texto dirigido a una IA. Se quitó: mirá la publicación antes de seguir.',
    MIXED_SCRIPT: 'Este aviso tiene palabras con letras de otro alfabeto que parecen latinas. Leelo antes de seguir.',
}

const dateTimeFormatter = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

interface StatusAction {
    status: ApplicationStatusValue
    label: string
    icon: typeof Check
    variant?: 'default' | 'outline' | 'ghost'
}

// Botones de cada estado. Qué cambios se permiten lo dice la tabla de transiciones, que es la que aplica el servidor
const BUTTONS: Record<string, StatusAction[]> = {
    READY: [
        { status: 'APPROVED', label: 'Aprobar', icon: Check },
        { status: 'SKIPPED', label: 'Descartar', icon: X, variant: 'ghost' },
    ],
    APPROVED: [
        { status: 'READY', label: 'Volver a la cola', icon: RotateCcw, variant: 'outline' },
        { status: 'SKIPPED', label: 'Descartar', icon: X, variant: 'ghost' },
    ],
    NEEDS_USER: [
        { status: 'APPLIED', label: 'Ya la envié yo', icon: Send },
        { status: 'APPROVED', label: 'Reintentar con Claude', icon: RotateCcw, variant: 'outline' },
        { status: 'SKIPPED', label: 'Descartar', icon: X, variant: 'ghost' },
    ],
    // Lo que respondió la empresa: sin esto las estadísticas no saben qué portal termina en entrevista
    APPLIED: [
        { status: 'INTERVIEW', label: 'Me llamaron a entrevista', icon: PhoneCall },
        { status: 'REJECTED', label: 'Me rechazaron', icon: X, variant: 'ghost' },
    ],
    // Desde acá sin pasar por enviada, que borraría la entrevista de las estadísticas
    INTERVIEW: [
        { status: 'REJECTED', label: 'Me rechazaron', icon: X, variant: 'ghost' },
        { status: 'NO_RESPONSE', label: 'No me respondieron más', icon: MailX, variant: 'ghost' },
    ],
    // Una empresa puede contestar tarde
    NO_RESPONSE: [
        { status: 'INTERVIEW', label: 'Me llamaron a entrevista', icon: PhoneCall },
        { status: 'REJECTED', label: 'Me rechazaron', icon: X, variant: 'ghost' },
    ],
}

/** Lo que se ofrece: los botones cuyo cambio el servidor acepta desde ese estado. */
const ACTIONS: Record<string, StatusAction[]> = Object.fromEntries(
    Object.entries(BUTTONS).map(([from, buttons]) => [from, buttons.filter((button) => canTransition('USER', from, button.status))])
)

type QueueCardVariant = 'pending' | 'submitted'
type OnStatus = (item: QueueItem, status: ApplicationStatusValue) => void
/** `form` es con qué nombre está anotado el detalle a medio escribir. Devuelve si se descartó. */
type OnSkip = (item: QueueItem, reason: SkipReason | undefined, detail: string | undefined, form: string) => Promise<boolean>

interface SkipFormProps {
    owner: UnsavedOwner
    onSkip: (reason: SkipReason | undefined, detail: string | undefined, form: string) => Promise<boolean>
    onCancel: () => void
}

/** Descartar pide el motivo: con eso KeyWords aprende qué no traer más. */
function SkipForm({ owner, onSkip, onCancel }: SkipFormProps) {
    const [reason, setReason] = useState<SkipReason | ''>('')
    const [detail, setDetail] = useState('')
    const [busy, setBusy] = useState(false)
    const unsaved = useUnsaved()
    const key = useUnsavedWork(detail.trim() ? { ...owner, kind: 'skip', text: detail } : null)

    const submit = async () => {
        const finish = unsaved.saving(key)
        let isSkipped = false
        setBusy(true)
        try {
            isSkipped = await onSkip(reason || undefined, detail.trim() || undefined, key)
        } finally {
            setBusy(false)
            finish(isSkipped)
        }
    }

    const cancel = () => {
        unsaved.discard(key)
        onCancel()
    }

    const detailPlaceholder = reason === 'TECH' ? 'Qué tecnología (Go, PHP, Java…)' : reason === 'COMPANY' ? 'Empresa (si no es la de la oferta)' : reason === 'LANGUAGE' ? 'Qué idioma (alemán, portugués…)' : 'Detalle (opcional)'

    return (
        <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
            <Select value={reason} onValueChange={(value) => setReason(isSkipReason(value) ? value : '')}>
                <SelectTrigger className="w-[220px]" aria-label="Motivo del descarte">
                    <SelectValue placeholder="¿Por qué? (opcional)" />
                </SelectTrigger>
                <SelectContent>
                    {SKIP_REASONS.map((value) => (
                        <SelectItem key={value} value={value}>
                            {SKIP_REASON_LABELS[value]}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            <Input value={detail} onChange={(event) => setDetail(event.target.value)} placeholder={detailPlaceholder} className="w-60" maxLength={200} />
            <Button size="sm" variant="ghost" onClick={submit} disabled={busy}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <X className="size-4" />}
                Descartar
            </Button>
            <Button size="sm" variant="outline" onClick={cancel} disabled={busy}>
                Cancelar
            </Button>
            {(reason === 'TECH' || reason === 'COMPANY') && (
                <p className="basis-full text-xs text-muted-foreground">KeyWords va a dejar de traer ofertas así.</p>
            )}
        </div>
    )
}

/** Estados que tienen botones en cada pestaña: las enviadas solo marcan la respuesta de la empresa. */
const STATUSES_WITH_ACTIONS: Record<QueueCardVariant, string[]> = {
    pending: ['READY', 'APPROVED', 'NEEDS_USER'],
    submitted: ['APPLIED', 'INTERVIEW', 'NO_RESPONSE'],
}

const RESULT_BADGES: Record<string, string> = { INTERVIEW: 'Entrevista', REJECTED: 'Rechazada', NO_RESPONSE: 'Sin respuesta' }

const sameLetter = (a: string, b: string) => a.trim() === b.trim()

/** Carta de una oferta pendiente: la que Claude va a usar. Se puede generar con la IA y editar. */
function CoverLetterEditor({ item, owner }: { item: QueueItem; owner: UnsavedOwner }) {
    // Claude también la escribe, y la misma oferta puede estar abierta en otra ventana
    const [letter, setLetter] = useEditedCopy(item.coverLetter ?? '', sameLetter)
    const { saved, value: text } = letter
    const [isOpen, setIsOpen] = useState(false)
    const [busy, setBusy] = useState<'save' | 'generate' | null>(null)
    // Lo que la revisión automática encontró en la carta guardada (otro idioma, tecnologías que el CV no respalda,
    // links ajenos). No viaja con la cola: se pide con la carta abierta, cada vez que cambia la guardada. `letter` dice
    // de cuál son: las de otra no se muestran.
    const [review, setReview] = useState<{ letter: string; warnings: string[] }>({ letter: '', warnings: [] })
    const reviewed = useRef('')
    const warnings = review.letter === saved ? review.warnings : []
    const isDirty = text.trim() !== '' && !sameLetter(text, saved)
    const unsaved = useUnsaved()
    const key = useUnsavedWork(isDirty ? { ...owner, kind: 'letter', text } : null)

    useEffect(() => {
        if (!isOpen || !saved || reviewed.current === saved) return
        reviewed.current = saved
        reviewApplicationCoverLetter(item.id)
            .then((result) => {
                if (result.ok) setReview({ letter: saved, warnings: result.data.warnings })
            })
            .catch(() => {
                // Sin la revisión la carta se puede seguir leyendo y editando
            })
    }, [isOpen, saved, item.id])

    const generate = async () => {
        if (saved || isDirty) {
            const confirmed = await confirmAction({
                title: '¿Reemplazar la carta actual?',
                description: `La IA escribe una nueva y se pierde ${[saved && 'la que tenés guardada', isDirty && 'lo que editaste'].filter(Boolean).join(' y ')}.`,
                confirmLabel: 'Reemplazar',
                destructive: true,
            })
            if (!confirmed) return
        }
        setBusy('generate')
        try {
            const result = await generateApplicationCoverLetter(item.id)
            if (!result.ok) return void toast.error(result.message)
            const generated = result.data.text
            reviewed.current = generated
            setReview({ letter: generated, warnings: result.data.warnings })
            setLetter((current) => ({ ...markSaved(current, generated), value: generated }))
        } catch {
            toast.error('No se pudo generar la carta')
        } finally {
            setBusy(null)
        }
    }

    const save = async () => {
        const finish = unsaved.saving(key)
        let isSaved = false
        setBusy('save')
        try {
            const result = await saveApplicationCoverLetter(item.id, text)
            if (!result.ok) return void toast.error(result.message)
            isSaved = true
            setLetter((current) => markSaved(current, text.trim()))
            toast.success('Carta guardada')
        } catch {
            toast.error('No se pudo guardar la carta')
        } finally {
            setBusy(null)
            finish(isSaved)
        }
    }

    return (
        <details className="text-sm" onToggle={(event) => setIsOpen(event.currentTarget.open)}>
            <summary className="cursor-pointer font-medium">
                Carta de presentación {saved ? '' : '(sin generar)'}
            </summary>
            <div className="mt-3 space-y-2">
                {warnings.length > 0 && (
                    <div role="alert" className="flex gap-2 rounded bg-yellow-500/10 p-2 text-yellow-600">
                        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                        <div>
                            <p className="font-medium">Revisá la carta antes de enviarla:</p>
                            <ul className="list-disc pl-4">
                                {warnings.map((warning) => (
                                    <li key={warning} className="break-words">{warning}</li>
                                ))}
                            </ul>
                        </div>
                    </div>
                )}
                {saved || text ? (
                    <Textarea
                        value={text}
                        onChange={(event) => {
                            const { value } = event.target
                            setLetter((current) => edit(current, value, sameLetter))
                        }}
                        readOnly={busy === 'generate'}
                        aria-label="Carta de presentación"
                        className="min-h-48"
                    />
                ) : (
                    <p className="text-muted-foreground">
                        Todavía no hay carta. Claude la genera solo si el formulario tiene campo de carta; también podés generarla ahora.
                    </p>
                )}
                {/* Con un pedido en curso la lista nueva puede traer la propia antes que la respuesta */}
                {letter.isOutdated && busy === null && (
                    <OutdatedNotice saved={saved} isBlank={text.trim() === ''} onUse={() => setLetter(startEdit(saved))}>
                        La carta guardada cambió mientras la editabas.
                    </OutdatedNotice>
                )}
                <div className="flex flex-wrap gap-2">
                    {isDirty && (
                        <Button size="sm" onClick={save} disabled={busy !== null}>
                            {busy === 'save' && <Loader2 className="size-4 animate-spin" />}
                            Guardar carta
                        </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={generate} disabled={busy !== null}>
                        {busy === 'generate' ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                        {saved ? 'Regenerar con IA' : 'Generar con IA'}
                    </Button>
                </div>
            </div>
        </details>
    )
}

interface QueueCardProps {
    item: QueueItem
    variant: QueueCardVariant
    people?: PeopleData['byApplication']
    onStatus: OnStatus
    onSkip?: OnSkip
}

function QueueCard({ item, variant, people, onStatus, onSkip }: QueueCardProps) {
    const [skipping, setSkipping] = useState(false)
    const titleId = useId()
    const owner: UnsavedOwner = { place: 'queue', applicationId: item.id, name: candidateName(item) }
    const formUrl = item.applyUrl ?? item.link
    // En las pendientes la carta se edita aparte; en las enviadas es parte de lo que se envió
    const isPending = variant === 'pending'
    const hasRecord = item.answers.length > 0 || !!item.cvVariantName || (!isPending && !!item.coverLetter)
    const actions = STATUSES_WITH_ACTIONS[variant].includes(item.status) ? ACTIONS[item.status] : undefined
    // Una aprobada que no aprobó el usuario lo dice: así se distingue de las que él revisó
    const approval = approvalNote(item.status, item.approvedBy)

    const act = (action: StatusAction) => {
        // Descartar pregunta el motivo antes; el resto cambia el estado directo
        if (action.status === 'SKIPPED' && onSkip) return setSkipping(true)
        onStatus(item, action.status)
    }

    return (
        <li className="space-y-3 rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                    <p id={titleId} className="font-medium">{item.jobTitle}</p>
                    <p className="text-sm text-muted-foreground">
                        {item.company ?? 'Empresa sin cargar'} ·{' '}
                        {item.appliedAt ? `enviada ${dateTimeFormatter.format(new Date(item.appliedAt))}` : `cargada ${item.date}`}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {!isPending && RESULT_BADGES[item.status] && <Badge>{RESULT_BADGES[item.status]}</Badge>}
                    {item.score !== null && <Badge variant="secondary">Match {item.score}%</Badge>}
                    {item.applyMode && <Badge variant="outline">{APPLY_MODE_LABELS[item.applyMode] ?? item.applyMode}</Badge>}
                    {approval && <Badge variant="outline">{approval}</Badge>}
                </div>
            </div>

            <div className="flex flex-wrap gap-4 text-sm">
                {item.link && (
                    <a href={item.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                        Publicación <ExternalLink className="size-3" />
                    </a>
                )}
                {formUrl && formUrl !== item.link && (
                    <a href={formUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                        Formulario <ExternalLink className="size-3" />
                    </a>
                )}
            </div>

            {isPending &&
                item.postingWarnings.map((kind) => (
                    <p key={kind} className="flex gap-2 rounded bg-yellow-500/10 p-2 text-sm text-yellow-600">
                        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        {POSTING_WARNINGS[kind]}
                    </p>
                ))}

            {item.notes && <p className="rounded-md bg-muted px-3 py-2 text-sm">{item.notes}</p>}

            {hasRecord && (
                <details className="text-sm">
                    <summary className="cursor-pointer font-medium">Qué se envió</summary>
                    <div className="mt-3 space-y-4">
                        {item.cvVariantName && (
                            <p>
                                <span className="text-muted-foreground">CV usado:</span> {item.cvVariantName}
                            </p>
                        )}
                        {item.answers.length > 0 && (
                            <dl className="space-y-2">
                                {item.answers.map((answer, index) => (
                                    <div key={index}>
                                        <dt className="text-muted-foreground">{answer.question}</dt>
                                        <dd className="whitespace-pre-wrap">{answer.answer}</dd>
                                    </div>
                                ))}
                            </dl>
                        )}
                        {item.coverLetter && !isPending && (
                            <div className="space-y-1">
                                <p className="text-muted-foreground">Carta de presentación</p>
                                <p className="whitespace-pre-wrap rounded-md border p-3">{item.coverLetter}</p>
                            </div>
                        )}
                    </div>
                </details>
            )}

            {isPending && <CoverLetterEditor item={item} owner={owner} />}

            {!isPending && isSentStatus(item.status) && (
                <InterviewCard
                    application={item}
                    people={people?.[item.id]}
                    titleId={titleId}
                    owner={owner}
                    onReject={canTransition('USER', item.status, 'REJECTED') ? () => onStatus(item, 'REJECTED') : undefined}
                />
            )}

            {skipping && onSkip ? (
                <SkipForm owner={owner} onSkip={(reason, detail, form) => onSkip(item, reason, detail, form)} onCancel={() => setSkipping(false)} />
            ) : (
                actions && (
                    <div className="flex flex-wrap gap-2">
                        {actions.map((action) => (
                            <Button key={action.status} size="sm" variant={action.variant ?? 'default'} onClick={() => act(action)}>
                                <action.icon className="size-4" />
                                {action.label}
                            </Button>
                        ))}
                    </div>
                )
            )}
        </li>
    )
}

const DEFAULT_BULK_SCORE = 50

/** Aprueba de una vez las ofertas por aprobar, de las que se ven, con match igual o mayor al elegido. */
function BulkApprove({ ready, onApproved }: { ready: QueueItem[]; onApproved: (ids: string[], approved: number) => Promise<void> }) {
    const [minScore, setMinScore] = useState(DEFAULT_BULK_SCORE)
    const [busy, setBusy] = useState(false)
    const unsaved = useUnsaved()
    // Lo que se cuenta acá es lo que se manda a aprobar: el servidor no aprueba nada que no esté en esta lista
    const selection = selectBulkApproval(ready, minScore)
    const count = selection.ids.length

    const approve = async () => {
        const confirmed = await confirmAction({
            title: `¿Aprobar ${count} ofertas?`,
            description: bulkApprovalDescription(minScore, selection),
            confirmLabel: `Aprobar ${count}`,
        })
        // Cambian de pestaña, con la carta que se esté editando
        const release = confirmed && (await unsaved.confirmLoss([{ place: 'queue', applicationIds: selection.ids }]))
        if (!release) return
        let isDone = false
        setBusy(true)
        try {
            const result = await approveQueueByScore(minScore, selection.ids)
            if (!result.ok) return void toast.error(result.message)
            isDone = true
            const { approved } = result.data
            await onApproved(selection.ids, approved)
            if (approved === count) toast.success(`Aprobaste ${approved}.`)
            else toast.message(`Aprobaste ${approved} de ${count}.`, { description: 'Las demás cambiaron de estado mientras tanto.' })
        } catch {
            toast.error('No se pudieron aprobar')
        } finally {
            setBusy(false)
            release(isDone)
        }
    }

    if (ready.length === 0) return null
    return (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 text-sm">
            <label htmlFor="bulkScore">Aprobar todas las de match ≥</label>
            <Input
                id="bulkScore"
                type="number"
                min={0}
                max={100}
                value={minScore}
                onChange={(event) => setMinScore(Number(event.target.value))}
                className="w-20"
            />
            <span>%</span>
            <Button size="sm" onClick={approve} disabled={busy || count === 0}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCheck className="size-4" />}
                Aprobar {count}
            </Button>
        </div>
    )
}

function QueueList({
    items,
    empty,
    variant = 'pending',
    people,
    onStatus,
    onSkip,
}: {
    items: QueueItem[]
    empty: string
    variant?: QueueCardVariant
    people?: PeopleData['byApplication']
    onStatus: OnStatus
    onSkip?: OnSkip
}) {
    if (items.length === 0) return <p className="py-6 text-sm text-muted-foreground">{empty}</p>
    return (
        <ul className="space-y-3">
            {items.map((item) => (
                <QueueCard key={item.id} item={item} variant={variant} people={people} onStatus={onStatus} onSkip={onSkip} />
            ))}
        </ul>
    )
}

/** `people` se muestra como llega de la página, sin copia propia. */
export function QueueBoard({ initial, people }: { initial: QueueData; people: PeopleData['byApplication'] }) {
    const [pending, setPending] = useState(initial.pending)
    const [submitted, setSubmitted] = useState(initial.submitted)
    // La página vuelve a mandar la cola después de cada cambio, también de los que se hacen en "Para seguir":
    // se toma esa lista en vez de seguir mostrando la de cuando se abrió
    const unsaved = useUnsaved()
    const [shown, setShown] = useState(initial)
    if (shown !== initial) {
        setShown(initial)
        setPending(initial.pending)
        setSubmitted(initial.submitted)
    }

    const skipItem: OnSkip = async (item, reason, detail, form) => {
        const release = await unsaved.confirmLoss([{ place: 'queue', applicationIds: [item.id] }], { except: form })
        if (!release) return false
        let isDone = false
        try {
            const result = await skipApplication(item.id, reason, detail)
            isDone = result.ok
            if (!result.ok) {
                toast.error(result.message)
                return false
            }
            setPending((current) => current.filter((entry) => entry.id !== item.id))
            toast.success('Descartada')
            for (const learned of result.data.learned) {
                toast.message(`KeyWords aprendió: ${LEARNED_LABELS[learned.kind](learned.value)}`, {
                    description: 'Lo ves y lo podés borrar en "Búsqueda diaria de ofertas".',
                })
            }
        } catch {
            toast.error('No se pudo descartar')
        } finally {
            release(isDone)
        }
        return isDone
    }

    const changeStatus = async (item: QueueItem, status: ApplicationStatusValue) => {
        // La tarjeta cambia de pestaña o se va, con la carta que se esté editando
        const release = await unsaved.confirmLoss([{ place: 'queue', applicationIds: [item.id] }])
        if (!release) return
        let isDone = false
        try {
            const result = await updateApplicationStatus(item.id, status)
            isDone = result.ok
            if (!result.ok) return void toast.error(result.message)
            // Lo que sale de los estados de la cola desaparece de esta vista. Lo que el usuario aprueba acá queda
            // aprobado por él, y lo que devuelve a la cola ya no tiene quién lo aprobó (igual que en el servidor)
            const approvedBy = status === 'APPROVED' ? 'USER' : null
            setPending((current) =>
                ['READY', 'APPROVED', 'NEEDS_USER'].includes(status)
                    ? current.map((entry) => (entry.id === item.id ? { ...entry, status, approvedBy } : entry))
                    : current.filter((entry) => entry.id !== item.id)
            )
            // "Ya la envié yo": el servidor le puso fecha de envío, así que pasa a la lista de enviadas
            if (status === 'APPLIED') {
                const sent = { ...item, status, appliedAt: item.appliedAt ?? new Date().toISOString() }
                setSubmitted((current) => [sent, ...current.filter((entry) => entry.id !== item.id)])
            }
        } catch {
            toast.error('No se pudo cambiar el estado')
        } finally {
            release(isDone)
        }
    }

    // Una enviada sigue en su lista: solo cambia la respuesta de la empresa. La que se va es la de "Para seguir"
    const changeSubmittedStatus = async (item: QueueItem, status: ApplicationStatusValue) => {
        const release = await unsaved.confirmLoss([{ place: 'follow-up', applicationIds: [item.id] }])
        if (!release) return
        let isDone = false
        try {
            const result = await updateApplicationStatus(item.id, status)
            isDone = result.ok
            if (!result.ok) return void toast.error(result.message)
            setSubmitted((current) => current.map((entry) => (entry.id === item.id ? { ...entry, status } : entry)))
        } catch {
            toast.error('No se pudo cambiar el estado')
        } finally {
            release(isDone)
        }
    }

    // Si el servidor aprobó todas las pedidas, se marcan acá. Si aprobó menos, alguna cambió de estado mientras
    // tanto y no se sabe cuál: se vuelve a leer la cola para mostrar cómo quedó de verdad
    const markApproved = async (ids: string[], approved: number) => {
        if (approved === ids.length) {
            const approvedIds = new Set(ids)
            return setPending((current) =>
                current.map((entry) => (approvedIds.has(entry.id) ? { ...entry, status: 'APPROVED', approvedBy: 'USER' } : entry))
            )
        }
        try {
            const fresh = await getQueue()
            setPending(fresh.pending)
            setSubmitted(fresh.submitted)
        } catch {
            toast.message('Recargá la página para ver la cola al día.')
        }
    }

    const byStatus = (status: string) => pending.filter((item) => item.status === status)
    const ready = byStatus('READY')
    const approved = byStatus('APPROVED')
    const needsUser = byStatus('NEEDS_USER')

    const [tab, setTab] = useState(needsUser.length > 0 ? 'needs-user' : 'approved')
    // Una pestaña abierta queda montada aunque se mire otra: así no se pierde lo que se esté escribiendo ahí
    const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([tab]))
    const openTab = (value: string) => {
        setTab(value)
        setVisited((current) => new Set(current).add(value))
    }
    const panel = (value: string) => ({ value, forceMount: visited.has(value) || undefined, className: 'data-[state=inactive]:hidden' }) as const

    return (
        <Tabs value={tab} onValueChange={openTab} className="space-y-4">
            <TabsList className="flex h-auto flex-wrap">
                <TabsTrigger value="ready">Por aprobar ({ready.length})</TabsTrigger>
                <TabsTrigger value="approved">Aprobadas ({approved.length})</TabsTrigger>
                <TabsTrigger value="needs-user">Requieren acción ({needsUser.length})</TabsTrigger>
                <TabsTrigger value="submitted">Enviadas ({submitted.length})</TabsTrigger>
            </TabsList>
            <TabsContent {...panel('ready')}>
                <BulkApprove ready={ready} onApproved={markApproved} />
                <QueueList items={ready} onStatus={changeStatus} onSkip={skipItem} empty="No hay ofertas esperando tu aprobación." />
            </TabsContent>
            <TabsContent {...panel('approved')}>
                <QueueList
                    items={approved}
                    onStatus={changeStatus}
                    onSkip={skipItem}
                    empty='No hay ofertas aprobadas. Cargá una con "Que la complete Claude" o aprobá alguna de la cola.'
                />
            </TabsContent>
            <TabsContent {...panel('needs-user')}>
                <QueueList items={needsUser} onStatus={changeStatus} onSkip={skipItem} empty="Nada trabado: Claude no necesitó ayuda." />
            </TabsContent>
            <TabsContent {...panel('submitted')}>
                <QueueList
                    items={submitted}
                    variant="submitted"
                    people={people}
                    onStatus={changeSubmittedStatus}
                    empty="Todavía no hay postulaciones enviadas."
                />
            </TabsContent>
        </Tabs>
    )
}
