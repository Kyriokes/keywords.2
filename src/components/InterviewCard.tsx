'use client'

import { useRef, useState, useTransition, type RefObject } from 'react'
import { CalendarPlus, Download, Pencil, Trash2, Video } from 'lucide-react'
import { toast } from 'sonner'
import { ContactList } from '@/components/ContactList'
import { InterviewForm } from '@/components/InterviewForm'
import { Button } from '@/components/ui/button'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { NativeSelect } from '@/components/ui/native-select'
import { removeInterview, setInterviewOutcome } from '@/actions/interview-actions'
import { buildIcs } from '@/lib/applications/ics'
import {
    canAddInterview,
    DEFAULT_DURATION_MINUTES,
    endOf,
    icsFileName,
    interviewTitle,
    OUTCOME_LABELS,
    splitInterviews,
    type ApplicationPeople,
    type InterviewItem,
} from '@/lib/applications/interview'
import { INTERVIEW_OUTCOMES, isInterviewOutcome } from '@/lib/applications/interviewKinds'
import { needsRefresh } from '@/lib/applications/transitions'
import { useClock, type Clock } from '@/lib/useClock'
import { httpsLink, LIMITS } from '@/lib/validation'
import { describeInstant } from '@/lib/zonedTime'

type FormName = 'interview' | 'contact'

/** Los formularios con algo escrito que se perdería si la tarjeta sale de su lista. */
export type UnsavedForms = RefObject<Set<FormName>>

/** Anota si ese formulario tiene algo escrito. */
export function markUnsaved(unsaved: UnsavedForms, name: FormName, isDirty: boolean) {
    if (isDirty) unsaved.current.add(name)
    else unsaved.current.delete(name)
}

/** true si se puede seguir: no hay nada a medio cargar, o el usuario acepta perderlo. `except` es lo que se está guardando. */
export async function confirmUnsavedLoss(unsaved: UnsavedForms, except?: FormName): Promise<boolean> {
    if (![...unsaved.current].some((name) => name !== except)) return true
    return confirmAction({
        title: '¿Seguir sin guardar lo que cargaste?',
        description: 'Tenés una entrevista o un contacto a medio cargar en esta postulación: lo que escribiste se pierde.',
        confirmLabel: 'Seguir igual',
        destructive: true,
    })
}

const EMPTY: ApplicationPeople = { interviews: [], contacts: [] }

interface InterviewCardProps {
    application: { id: string; jobTitle: string; company: string | null; status: string }
    people: ApplicationPeople | undefined
    /** El título de la tarjeta, para que cada botón diga de cuál es. */
    titleId?: string
    unsaved: UnsavedForms
    /** Pregunta por lo demás que se perdería si la tarjeta sale de su lista. */
    confirmMove?: () => Promise<boolean>
    /** Corre cuando la tarjeta pudo cambiar de lugar. */
    onMoved?: () => void
    /** Pasa la postulación a rechazada. Sin esto no se ofrece. */
    onReject?: () => void
}

const allow = async () => true

/** Las entrevistas y los contactos de una postulación, en su tarjeta. */
export function InterviewCard({ application, people = EMPTY, titleId, unsaved, confirmMove = allow, onMoved, onReject }: InterviewCardProps) {
    const clock = useClock()
    const { interviews, contacts } = people
    /** El id de la que se edita, o "new". */
    const [open, setOpen] = useState<string | null>(null)
    const rootRef = useRef<HTMLDivElement>(null)
    const edited = interviews.find(({ id }) => id === open) ?? null

    const close = () => {
        const opener = open
        setOpen(null)
        requestAnimationFrame(() => {
            const find = (name: string) => rootRef.current?.querySelector<HTMLButtonElement>(`[data-interview="${name}"]`)
            ;((opener && find(opener)) || find('new'))?.focus()
        })
    }

    const moved = () => {
        if (!onMoved) return close()
        setOpen(null)
        onMoved()
    }

    const main = clock ? splitInterviews(interviews, clock.now.getTime()) : { main: null, others: [] }
    const render = (interview: InterviewItem) => (
        <InterviewRow
            key={interview.id}
            interview={interview}
            application={application}
            clock={clock!}
            titleId={titleId}
            isEditing={open !== null}
            onEdit={() => setOpen(interview.id)}
            confirmRemoval={async () => (await confirmMove()) && (await confirmUnsavedLoss(unsaved))}
            onRemoved={() => (onMoved ? onMoved() : rootRef.current?.focus())}
            onReject={onReject}
        />
    )

    return (
        <div ref={rootRef} tabIndex={-1} className="space-y-3 text-sm outline-none">
            {main.main && render(main.main)}
            {main.others.length > 0 && (
                <details>
                    <summary className="cursor-pointer font-medium">Otras entrevistas ({main.others.length})</summary>
                    <div className="mt-3 space-y-3">{main.others.map(render)}</div>
                </details>
            )}

            {clock && open !== null && (open === 'new' || edited) ? (
                <InterviewForm
                    key={open}
                    applicationId={application.id}
                    interviews={interviews}
                    edited={edited}
                    clock={clock}
                    onDirtyChange={(isDirty) => markUnsaved(unsaved, 'interview', isDirty)}
                    confirmMove={async () => (await confirmMove()) && (await confirmUnsavedLoss(unsaved, 'interview'))}
                    onSaved={moved}
                    onStale={moved}
                    onCancel={close}
                />
            ) : (
                canAddInterview(application.status) &&
                interviews.length < LIMITS.interviewsPerApplication && (
                    <Button size="sm" variant="outline" data-interview="new" aria-describedby={titleId} onClick={() => setOpen('new')}>
                        <CalendarPlus className="size-4" />
                        Agregar entrevista
                    </Button>
                )
            )}

            <details>
                <summary className="cursor-pointer font-medium">Contactos ({contacts.length})</summary>
                <div className="mt-3">
                    <ContactList contacts={contacts} applicationId={application.id} company={application.company} onDirtyChange={(isDirty) => markUnsaved(unsaved, 'contact', isDirty)} />
                </div>
            </details>
        </div>
    )
}

/** Baja el archivo que cualquier calendario sabe abrir. Se arma en el navegador. */
function downloadIcs(application: InterviewCardProps['application'], interview: InterviewItem) {
    const ics = buildIcs({
        id: interview.id,
        title: interviewTitle(application, interview.round),
        startsAt: new Date(interview.startsAt),
        durationMinutes: interview.durationMinutes ?? DEFAULT_DURATION_MINUTES,
        meetingUrl: interview.meetingUrl,
    })
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = icsFileName(application)
    link.click()
    // Algunos navegadores empiezan a bajarlo después del clic
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

interface InterviewRowProps extends Pick<InterviewCardProps, 'application' | 'titleId' | 'onReject'> {
    interview: InterviewItem
    clock: Clock
    isEditing: boolean
    onEdit: () => void
    confirmRemoval: () => Promise<boolean>
    onRemoved: () => void
}

function InterviewRow({ interview, application, clock, titleId, isEditing, onEdit, confirmRemoval, onRemoved, onReject }: InterviewRowProps) {
    const [busy, startTransition] = useTransition()
    const startsAt = new Date(interview.startsAt)
    const { here, there } = describeInstant(startsAt, clock.timeZone, interview.timeZone, clock.now)
    const link = interview.meetingUrl && httpsLink(interview.meetingUrl)
    const hasStarted = startsAt <= clock.now
    // En curso todavía sirve el link: se puede llegar tarde
    const hasEnded = endOf(interview) <= clock.now.getTime()
    const details = [`Ronda ${interview.round}`, interview.durationMinutes && `${interview.durationMinutes} min`, interview.platform].filter(Boolean)

    const remove = async () => {
        const confirmed = await confirmAction({
            title: '¿Borrar esta entrevista?',
            description: `La del ${here}. La postulación queda en el estado en que está, y si la agregaste a tu calendario ahí no se borra.`,
            confirmLabel: 'Borrar',
            destructive: true,
        })
        if (!confirmed || !(await confirmRemoval())) return
        startTransition(async () => {
            try {
                const result = await removeInterview(interview.id)
                if (result.ok) toast.success('Entrevista borrada')
                else toast.error(result.message)
                if (needsRefresh(result)) onRemoved()
            } catch {
                toast.error('No se pudo borrar la entrevista')
            }
        })
    }

    const setOutcome = (value: string) =>
        startTransition(async () => {
            const outcome = isInterviewOutcome(value) ? value : null
            try {
                const result = await setInterviewOutcome(interview.id, outcome)
                if (!result.ok) return void toast.error(result.message)
                toast.success('Resultado anotado')
            } catch {
                return void toast.error('No se pudo anotar el resultado')
            }
            // El resultado no cambia el estado solo: se ofrece
            if (outcome !== 'REJECTED' || !onReject) return
            const confirmed = await confirmAction({
                title: '¿Pasar la postulación a "Rechazada"?',
                description: 'Si seguís en carrera por otro lado, dejala como está. El resultado de la entrevista ya quedó anotado.',
                confirmLabel: 'Pasar a rechazada',
                cancelLabel: 'Dejarla como está',
            })
            if (confirmed) onReject()
        })

    return (
        <div className="space-y-2 rounded-md bg-muted px-3 py-2">
            <div>
                <p className="break-words font-medium">
                    <time dateTime={interview.startsAt}>{here}</time>
                    {there && <span className="font-normal"> ({there})</span>}
                </p>
                <p className="break-words text-muted-foreground">{details.join(' · ')}</p>
            </div>
            {interview.notes && <p className="whitespace-pre-wrap break-words">{interview.notes}</p>}
            {hasStarted && (
                <label className="flex flex-wrap items-center gap-2">
                    ¿Cómo te fue?
                    <NativeSelect className="w-auto" value={interview.outcome ?? ''} onChange={(event) => setOutcome(event.target.value)} disabled={busy}>
                        <option value="">Sin anotar</option>
                        {INTERVIEW_OUTCOMES.map((outcome) => (
                            <option key={outcome} value={outcome}>{OUTCOME_LABELS[outcome]}</option>
                        ))}
                    </NativeSelect>
                </label>
            )}
            <div className="flex flex-wrap items-center gap-2">
                {link && !hasEnded && (
                    <Button size="sm" variant="outline" asChild>
                        <a href={link} target="_blank" rel="noopener noreferrer" aria-describedby={titleId}>
                            <Video className="size-4" />
                            Abrir la reunión
                        </a>
                    </Button>
                )}
                {!hasEnded && (
                    <Button size="sm" variant="outline" aria-describedby={titleId} onClick={() => downloadIcs(application, interview)}>
                        <Download className="size-4" />
                        Agregar al calendario
                    </Button>
                )}
                <Button size="sm" variant="ghost" data-interview={interview.id} aria-describedby={titleId} onClick={onEdit} disabled={busy || isEditing}>
                    <Pencil className="size-4" />
                    Editar
                </Button>
                <Button size="sm" variant="ghost" aria-describedby={titleId} onClick={remove} disabled={busy || isEditing}>
                    <Trash2 className="size-4" />
                    Borrar
                </Button>
            </div>
        </div>
    )
}
