'use client'

import { useId, useRef, useState, useTransition } from 'react'
import { Check, Loader2, ScanSearch, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { useUnsaved, useUnsavedWork } from '@/components/QueueWorkspace'
import { Button } from '@/components/ui/button'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getReplyCandidates, recordReply } from '@/actions/follow-up-actions'
import type { ReplyCandidate } from '@/lib/applications/followUpQuery'
import { classifyReply, matchReply, summarizeReply, type ReplyKind } from '@/lib/applications/reply'
import { candidateName, findCandidates, replyEffect, replyHeadline, replyOptions, savedReplyText, REPLY_CHOICES, type ReplyChoice } from '@/lib/applications/replyView'
import { STATUS_LABELS, isApplicationStatus } from '@/lib/applications/status'
import { LOSS_QUESTIONS, type UnsavedOwner, type UnsavedWork } from '@/lib/unsavedWork'
import { needsRefresh } from '@/lib/applications/transitions'
import { LIMITS } from '@/lib/validation'

/** Cuántas postulaciones se dibujan juntas, y desde cuántas aparece el buscador. */
const MAX_OPTIONS = 10
const SEARCH_FROM = 6

const dateFormatter = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' })

/** Lo que se reconoció en el mail. */
interface Recognized {
    kind: ReplyKind
    evidence: string[]
    candidates: ReplyCandidate[]
    options: ReplyCandidate[]
    conflict: ReplyCandidate | null
    /** El resumen propuesto: lo que se aparta de esto lo escribió el usuario. */
    summary: string
}

/** Una respuesta recién anotada. */
export interface JustSaved {
    applicationId: string
    /** null si solo se cambió el estado, sin anotar una respuesta: no hay nada para deshacer. */
    replyId: string | null
    /** false si ya estaba y después pasó otra cosa: no se puede deshacer. */
    canUndo: boolean
    /** Si lo llamaron a una entrevista: se ofrece cargar la fecha. */
    isInterview: boolean
    text: string
}

interface ReplyOptions {
    /** La postulación de la tarjeta, si se pega desde una. */
    fixed: ReplyCandidate | null
    owner: UnsavedOwner
    /** Corre cuando cambió la lista: se guardó `saved` o, con null, la postulación ya no estaba como la veía el usuario. */
    onDone: (saved: JustSaved | null) => void
}

/**
 * El mail pegado y lo que se reconoció. El texto vive en la pantalla y no sale del navegador: al servidor viaja solo el
 * resumen que el usuario confirma. Mientras no se cierre, cambiar de panel no lo pierde.
 */
export function usePastedReply({ fixed, owner, onDone }: ReplyOptions) {
    const [text, setText] = useState('')
    const [found, setFound] = useState<Recognized | null>(null)
    const [choice, setChoice] = useState<ReplyChoice | null>(null)
    const [applicationId, setApplicationId] = useState<string | null>(null)
    const [note, setNote] = useState('')
    /** Volvió a cambiar el mail: el foco va al texto, porque el botón que lo tenía desaparece. */
    const [returned, setReturned] = useState(false)
    const [busy, startTransition] = useTransition()
    // Dos clics en el mismo instante llegan antes de que el botón se deshabilite
    const saving = useRef(false)
    const known = found && fixed ? [fixed, ...found.candidates] : (found?.candidates ?? [])
    const application = known.find(({ id }) => id === applicationId) ?? null
    const isDirty = found !== null && choice !== 'RECEIPT' && note !== found.summary && note.trim() !== ''
    const unsaved = useUnsaved()
    let work: UnsavedWork | null = null
    if (isDirty) work = { ...owner, kind: 'reply', text: note }
    else if (!found && text.trim()) work = { ...owner, kind: 'mail', text }
    const key = useUnsavedWork(work)

    /** true si se puede seguir: no hay un mail sin reconocer ni un resumen editado, o el usuario acepta perderlo. */
    const confirmLoss = async () => !work || (await confirmAction({ ...LOSS_QUESTIONS[work.kind], destructive: true }))

    const recognize = () =>
        startTransition(async () => {
            let candidates: ReplyCandidate[]
            try {
                candidates = await getReplyCandidates()
            } catch {
                toast.error('No se pudo leer tu lista de postulaciones. Probá de nuevo.')
                return
            }
            try {
                const { kind, evidence } = classifyReply(text)
                const { options, selected, conflict } = replyOptions(candidates, matchReply(text, candidates), fixed)
                const summary = summarizeReply(text, evidence)
                setFound({ kind, evidence, candidates, options, conflict, summary })
                setChoice(kind === 'UNKNOWN' ? null : kind)
                setApplicationId(selected)
                setNote(summary)
            } catch {
                toast.error('No se pudo leer el texto del mail. Probá pegando solo la respuesta.')
            }
        })

    /** Vuelve al mail para cambiarlo. */
    const back = async () => {
        if (!(await confirmLoss())) return
        setReturned(true)
        setFound(null)
    }

    const reset = () => {
        setText('')
        setFound(null)
        setReturned(false)
    }

    /** true si se cerró: con algo que se pierde, primero pregunta. */
    const close = async () => {
        if (!(await confirmLoss())) return false
        reset()
        return true
    }

    const save = async () => {
        if (saving.current || !choice || choice === 'RECEIPT' || !application) return
        saving.current = true
        // Su tarjeta se puede ir de la lista, y este aviso reemplaza al anterior
        const release = await unsaved.confirmLoss([{ place: 'follow-up', applicationIds: [application.id] }, { place: 'notice' }], { except: key })
        if (!release) {
            saving.current = false
            return
        }
        const finish = unsaved.saving(key)
        startTransition(async () => {
            let isSaved = false
            try {
                const result = await recordReply(application.id, choice, note)
                isSaved = result.ok
                if (result.ok) {
                    // Lo dice el aviso con "Deshacer", que se queda más que un toast
                    reset()
                    const { replyId, alreadySaved, canUndo } = result.data
                    onDone({ applicationId: application.id, replyId, canUndo, isInterview: choice === 'INTERVIEW', text: savedReplyText(choice, application, { alreadySaved, canUndo }) })
                } else {
                    toast.error(result.message)
                    // La lista con la que se reconoció quedó vieja: hay que volver a mirarla. Un resumen editado no se
                    // tira: queda a la vista para copiarlo o confirmarlo en otra
                    if (needsRefresh(result) && !isDirty) {
                        setFound(null)
                        onDone(null)
                    }
                }
            } catch {
                toast.error('No se pudo guardar la respuesta')
            } finally {
                saving.current = false
                finish(isSaved)
                release(isSaved)
            }
        })
    }

    return { text, setText, found, choice, setChoice, application, setApplicationId, note, setNote, busy, returned, recognize, back, close, save }
}

type PastedReply = ReturnType<typeof usePastedReply>

/** Elegir de cuál es: las que nombra el mail o, si no es ninguna de esas, todas con un buscador. */
function ApplicationPicker({ found, selected, onSelect }: { found: Recognized; selected: ReplyCandidate | null; onSelect: (id: string) => void }) {
    const [showAll, setShowAll] = useState(found.options.length === 0)
    const [query, setQuery] = useState('')
    const name = useId()
    const searchId = useId()
    const matching = showAll ? findCandidates(found.candidates, query) : found.options
    const shown = matching.slice(0, MAX_OPTIONS)
    const hidden = matching.length - shown.length
    const hasSearch = showAll && found.candidates.length >= SEARCH_FROM

    return (
        <fieldset className="min-w-0 space-y-2">
            <legend className="mb-2 font-medium">¿De qué postulación es?</legend>
            {found.conflict && (
                <p className="flex gap-2 rounded bg-yellow-500/10 p-2 text-yellow-600">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                    <span className="min-w-0 break-words">El mail nombra a {candidateName(found.conflict)}. Fijate que sea la correcta.</span>
                </p>
            )}
            {found.options.length === 0 && (
                <p className="text-muted-foreground">
                    {found.candidates.length === 0 ? 'No tenés postulaciones enviadas que esperen una respuesta.' : 'No encontré de cuál es: elegila de la lista.'}
                </p>
            )}
            {found.options.length > 0 && !showAll && !selected && <p className="text-muted-foreground">No estoy seguro de cuál es: elegila vos.</p>}
            {hasSearch && (
                <div className="space-y-1">
                    <Label htmlFor={searchId}>Buscar por empresa o puesto</Label>
                    <Input id={searchId} value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" />
                </div>
            )}
            {shown.map((candidate) => (
                <label key={candidate.id} className="flex cursor-pointer items-start gap-3 rounded-md border p-2 has-checked:border-primary">
                    <input
                        type="radio"
                        name={name}
                        checked={selected?.id === candidate.id}
                        onChange={() => onSelect(candidate.id)}
                        className="mt-1 size-4 shrink-0"
                    />
                    <span className="min-w-0">
                        <span className="block break-words">{candidateName(candidate)}</span>
                        <span className="block text-muted-foreground">
                            {isApplicationStatus(candidate.status) ? STATUS_LABELS[candidate.status] : candidate.status}
                            {candidate.appliedAt && ` · postulada el ${dateFormatter.format(new Date(candidate.appliedAt))}`}
                        </span>
                    </span>
                </label>
            ))}
            {hasSearch && (
                <p role="status" className="text-muted-foreground">
                    {matching.length === 0 ? 'Ninguna coincide con lo que buscás.' : hidden > 0 && `Hay ${hidden} más: escribí la empresa o el puesto para encontrarla.`}
                </p>
            )}
            {/* El mismo botón va y vuelve: si desapareciera se perdería el foco */}
            {found.options.length > 0 && found.candidates.length > found.options.length && (
                <Button type="button" size="sm" variant="ghost" onClick={() => setShowAll(!showAll)}>
                    {showAll ? 'Volver a la lista corta' : 'Es de otra'}
                </Button>
            )}
        </fieldset>
    )
}

/** Pegar, reconocer, corregir y confirmar. Nada se guarda ni cambia de estado hasta "Confirmar". */
export function ReplyPanel({ reply, onClose, autoFocus }: { reply: PastedReply; onClose: () => void; autoFocus?: boolean }) {
    const { text, found, choice, application, note, busy } = reply
    const textId = useId()
    const errorId = useId()
    const noteId = useId()
    const kindName = useId()
    const tooLong = text.length > LIMITS.replyText

    if (!found) {
        return (
            <form
                onSubmit={(event) => {
                    event.preventDefault()
                    if (!busy && text.trim() && !tooLong) reply.recognize()
                }}
                className="space-y-2 text-sm"
            >
                <Label htmlFor={textId}>Pegá el mail de la empresa</Label>
                <Textarea
                    id={textId}
                    value={text}
                    onChange={(event) => reply.setText(event.target.value)}
                    readOnly={busy}
                    autoFocus={autoFocus || reply.returned}
                    // El corrector de algunos navegadores manda el texto afuera para revisarlo
                    spellCheck={false}
                    autoComplete="off"
                    aria-invalid={tooLong}
                    aria-describedby={errorId}
                    className="max-h-80 min-h-32"
                />
                <p id={errorId} className={tooLong ? 'text-destructive' : 'text-muted-foreground'} role={tooLong ? 'alert' : undefined}>
                    {tooLong
                        ? `Son ${text.length.toLocaleString('es')} caracteres y el máximo es ${LIMITS.replyText.toLocaleString('es')}. Pegá solo la respuesta, sin los mails anteriores.`
                        : 'El mail se lee en tu navegador y no se guarda: solo queda el resumen que confirmes. Si querés, copiá también el asunto.'}
                </p>
                <div className="flex flex-wrap gap-2">
                    <Button type="submit" size="sm" disabled={!text.trim() || tooLong} aria-disabled={busy}>
                        {busy ? <Loader2 className="size-4 animate-spin" /> : <ScanSearch className="size-4" />}
                        Reconocer
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={busy}>
                        Cancelar
                    </Button>
                </div>
            </form>
        )
    }

    const isReceipt = choice === 'RECEIPT'
    return (
        <div className="space-y-4 text-sm">
            <div className="space-y-2">
                <p ref={focusOnMount} tabIndex={-1} className="break-words font-medium outline-none">
                    <Headline found={found} application={application} />
                </p>
                {found.evidence.length > 0 && (
                    <ul aria-label="Lo que dice el mail" className="space-y-1 text-muted-foreground">
                        {found.evidence.map((sentence) => (
                            <li key={sentence} className="line-clamp-4 break-words">
                                «{sentence}»
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <fieldset className="min-w-0">
                <legend className="mb-2 font-medium">¿Qué te contestaron?</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                    {REPLY_CHOICES.map(({ value, label }) => (
                        <label key={value} className="flex cursor-pointer items-start gap-3">
                            <input
                                type="radio"
                                name={kindName}
                                checked={choice === value}
                                onChange={() => reply.setChoice(value)}
                                className="mt-0.5 size-4 shrink-0"
                            />
                            {label}
                        </label>
                    ))}
                </div>
            </fieldset>

            {!isReceipt && (
                <>
                    <ApplicationPicker found={found} selected={application} onSelect={reply.setApplicationId} />
                    <div className="space-y-2">
                        <Label htmlFor={noteId}>Resumen que se guarda (podés editarlo o borrarlo)</Label>
                        <Textarea
                            id={noteId}
                            value={note}
                            onChange={(event) => reply.setNote(event.target.value)}
                            maxLength={LIMITS.followUpNote}
                            readOnly={busy}
                            spellCheck={false}
                        />
                    </div>
                </>
            )}

            <p role="status" className="break-words">
                {replyEffect(choice, application)}
            </p>
            <div className="flex flex-wrap gap-2">
                {isReceipt ? (
                    <Button type="button" size="sm" onClick={onClose}>
                        Listo
                    </Button>
                ) : (
                    <Button type="button" size="sm" onClick={reply.save} disabled={busy || !choice || !application}>
                        {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                        Confirmar
                    </Button>
                )}
                <Button type="button" size="sm" variant="outline" onClick={reply.back} disabled={busy}>
                    Cambiar el mail
                </Button>
                {!isReceipt && (
                    <Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={busy}>
                        Cancelar
                    </Button>
                )}
            </div>
        </div>
    )
}

const focusOnMount = (element: HTMLElement | null) => element?.focus()

/** Lo que se reconoció. No cambia con lo que el usuario elige después: eso lo dice el renglón de abajo. */
function Headline({ found, application }: { found: Recognized; application: ReplyCandidate | null }) {
    const [initial] = useState(found.conflict ? null : application)
    return replyHeadline(found.kind, initial)
}
