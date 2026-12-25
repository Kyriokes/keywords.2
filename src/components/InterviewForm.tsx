'use client'

import { useId, useRef, useState, useTransition, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { CalendarCheck, FileInput, Loader2, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { OutdatedNotice, useEditedCopy } from '@/components/EditedCopy'
import { useUnsaved, useUnsavedWork } from '@/components/QueueWorkspace'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { addInterview, editInterview } from '@/actions/interview-actions'
import { parseIcs, type IcsEvent } from '@/lib/applications/ics'
import { DEFAULT_DURATION_MINUTES, findStart, nextRound, type InterviewItem } from '@/lib/applications/interview'
import { edit, startEdit } from '@/lib/editedCopy'
import type { UnsavedOwner } from '@/lib/unsavedWork'
import type { Clock } from '@/lib/useClock'
import { LIMITS } from '@/lib/validation'
import { COMMON_ZONES, describeInstant, instantToWall, zoneCity, type WallInstant } from '@/lib/zonedTime'

/** Lo que hay escrito en los campos, como texto. */
interface Values {
    date: string
    time: string
    timeZone: string
    duration: string
    round: string
    platform: string
    meetingUrl: string
    notes: string
}

function initialValues(edited: InterviewItem | null, interviews: InterviewItem[], timeZone: string): Values {
    if (!edited) return { date: '', time: '', timeZone, duration: '', round: String(Math.min(nextRound(interviews), LIMITS.interviewRound)), platform: '', meetingUrl: '', notes: '' }
    const [date, time] = instantToWall(new Date(edited.startsAt), edited.timeZone).split('T')
    return {
        date,
        time,
        timeZone: edited.timeZone,
        duration: edited.durationMinutes?.toString() ?? '',
        round: String(edited.round),
        platform: edited.platform ?? '',
        meetingUrl: edited.meetingUrl ?? '',
        notes: edited.notes ?? '',
    }
}

/** Lo escrito en texto, por si hay que devolvérselo al usuario. */
function describeValues({ date, time, timeZone, duration, round, platform, meetingUrl, notes }: Values): string {
    const zone = timeZone && `(${zoneCity(timeZone)})`
    return [[date, time, zone].filter(Boolean).join(' '), duration && `${duration} minutos`, round && `Ronda ${round}`, platform, meetingUrl, notes].filter(Boolean).join('\n')
}

const sameValues = (a: Values, b: Values) => (Object.keys(a) as (keyof Values)[]).every((key) => a[key] === b[key])

/** Lo que hay que mirar de una invitación antes de guardar. */
function invitationWarnings(event: IcsEvent): string[] {
    return [
        event.cancelled && 'Es una cancelación: la empresa dio de baja esta entrevista. Cargala solo si sigue en pie.',
        event.allDay && 'No dice a qué hora es: elegila.',
        event.unknownZone && `La hora viene en la zona "${event.unknownZone}", que no reconozco: elegí cuál es.`,
        !event.timeZone && !event.unknownZone && !event.allDay && 'No dice de qué zona horaria es la hora: puse la tuya, fijate que sea la correcta.',
        event.repeats && 'Se repite: tomé solo la primera fecha.',
    ].filter((text) => typeof text === 'string')
}

const invitationExtras = (event: IcsEvent | null) => ({ duration: event?.durationMinutes?.toString() ?? '', meetingUrl: event?.meetingUrl ?? '' })

/**
 * Los campos que completa una invitación. Lo que no trae queda como lo escribió el usuario, pero no como lo dejó la
 * invitación anterior: su link sería el de otra reunión.
 */
function fromInvitation(event: IcsEvent, previous: IcsEvent | null, current: Values, localZone: string): Values {
    // En UTC la escriben los programas, no las personas: el instante ya se sabe y se muestra en la hora del usuario
    const timeZone = event.timeZone === 'UTC' ? localZone : (event.timeZone ?? (event.unknownZone ? '' : localZone))
    const [date, time] = instantToWall(event.startsAt, event.timeZone ? timeZone : 'UTC').split('T')
    const [extras, old] = [invitationExtras(event), invitationExtras(previous)]
    const keep = (key: keyof typeof extras) => extras[key] || (current[key] === old[key] ? '' : current[key])
    return { ...current, date, time: event.allDay ? '' : time, timeZone, duration: keep('duration'), meetingUrl: keep('meetingUrl') }
}

/** Pegar o elegir la invitación. Se lee en el navegador: el archivo no viaja ni se guarda. */
function InvitationReader({ onRead }: { onRead: (event: IcsEvent, previous: IcsEvent | null) => void }) {
    const [text, setText] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [read, setRead] = useState<IcsEvent | null>(null)
    /** La última que completó los campos, aunque después se haya intentado con otra que no se pudo leer. */
    const [last, setLast] = useState<IcsEvent | null>(null)
    const fileId = useId()
    const textId = useId()

    const parse = (content: string) => {
        const event = parseIcs(content)
        setRead(event)
        if (event) setLast(event)
        setError(event ? null : 'No encontré una entrevista con fecha en esa invitación. Revisá que sea un archivo .ics, o cargá los datos a mano.')
        if (event) onRead(event, last)
    }

    const tooBig = () => {
        setRead(null)
        setError('La invitación supera los 100 KB. Cargá los datos a mano.')
    }

    const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
        const input = event.target
        const file = input.files?.[0]
        if (!file) return
        if (file.size > LIMITS.icsBytes) tooBig()
        else {
            try {
                parse(await file.text())
            } catch {
                setRead(null)
                setError('No se pudo leer el archivo.')
            }
        }
        // Para poder elegir el mismo otra vez
        input.value = ''
    }

    const warnings = read ? invitationWarnings(read) : []
    return (
        <details className="rounded-md border p-3">
            <summary className="cursor-pointer font-medium">Tengo la invitación (.ics)</summary>
            <div className="mt-3 space-y-3">
                <div className="space-y-2">
                    <Label htmlFor={fileId}>Elegí el archivo</Label>
                    <Input id={fileId} type="file" accept=".ics,text/calendar" onChange={readFile} />
                </div>
                <div className="space-y-2">
                    <Label htmlFor={textId}>O pegá el contenido</Label>
                    <Textarea id={textId} value={text} onChange={(event) => setText(event.target.value)} spellCheck={false} autoComplete="off" className="max-h-40 min-h-20" />
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!text.trim()}
                        onClick={() => (new Blob([text]).size > LIMITS.icsBytes ? tooBig() : parse(text))}
                    >
                        <FileInput className="size-4" />
                        Completar con esto
                    </Button>
                </div>
                <p className="text-muted-foreground">Se lee en tu navegador y no se guarda: completa los campos de abajo para que los revises.</p>
            </div>
            <div role="status" className="space-y-2 not-empty:mt-3">
                {read && (
                    <>
                        <p className="break-words">
                            Completé los campos con la invitación{read.summary ? <> «{read.summary}»</> : null}. Revisalos antes de guardar.
                        </p>
                        {warnings.length > 0 && (
                            <div className="flex gap-2 rounded bg-yellow-500/10 p-2 text-yellow-600">
                                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                                <ul className="min-w-0 space-y-1">
                                    {warnings.map((warning) => (
                                        <li key={warning} className="break-words">{warning}</li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </>
                )}
            </div>
            {error && <p role="alert" className="mt-3 text-destructive">{error}</p>}
        </details>
    )
}

/** Todas las zonas: primero la del usuario y las más comunes, después el resto con el nombre que tienen. */
function ZoneOptions({ localZone, selected }: { localZone: string; selected: string }) {
    const cities = new Set([zoneCity(localZone)])
    const common = COMMON_ZONES.filter((zone) => !cities.has(zoneCity(zone)))
    const shown = new Set([localZone, ...common])
    const others = Intl.supportedValuesOf('timeZone').filter((zone) => !shown.has(zone))
    const isMissing = selected !== '' && !shown.has(selected) && !others.includes(selected)
    return (
        <>
            {selected === '' && <option value="">Elegí la zona…</option>}
            <optgroup label="Frecuentes">
                {isMissing && <option value={selected}>{zoneCity(selected)}</option>}
                <option value={localZone}>{zoneCity(localZone)} (tu zona)</option>
                {common.map((zone) => (
                    <option key={zone} value={zone}>{zone === 'UTC' ? 'UTC' : zoneCity(zone)}</option>
                ))}
            </optgroup>
            <optgroup label="Todas">
                {others.map((zone) => (
                    <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>
                ))}
            </optgroup>
        </>
    )
}

function Field({ label, children, className }: { label: string; children: (id: string) => ReactNode; className?: string }) {
    const id = useId()
    return (
        <div className={`min-w-0 space-y-2 ${className ?? ''}`}>
            <Label htmlFor={id}>{label}</Label>
            {children(id)}
        </div>
    )
}

interface InterviewFormProps {
    applicationId: string
    owner: UnsavedOwner
    interviews: InterviewItem[]
    /** La que se edita, o null para cargar una nueva. */
    edited: InterviewItem | null
    clock: Clock
    onSaved: () => void
    onCancel: () => void
}

/** Cargar o editar una entrevista. Nada se guarda hasta que el usuario lo confirma, tampoco con una invitación. */
export function InterviewForm({ applicationId, owner, interviews, edited, clock, onSaved, onCancel }: InterviewFormProps) {
    // La misma entrevista se edita desde "Para seguir" y desde "Enviadas"
    const [copy, setCopy] = useEditedCopy(initialValues(edited, interviews, clock.timeZone), sameValues, { isNew: !edited })
    const { saved, value: values } = copy
    const change = (next: (current: Values) => Values) => setCopy((current) => edit(current, next(current.value), sameValues))
    const [busy, startTransition] = useTransition()
    // Dos clics en el mismo instante llegan antes de que el botón se deshabilite
    const saving = useRef(false)
    const statusId = useId()
    const isDirty = !sameValues(values, saved)

    const unsaved = useUnsaved()
    const key = useUnsavedWork(isDirty ? { ...owner, kind: 'interview', text: describeValues(values) } : null)
    /** El instante de la última invitación que lo dice con su zona. */
    const [invited, setInvited] = useState<Date | null>(null)

    const set = (key: keyof Values) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        const { value } = event.target
        change((current) => ({ ...current, [key]: value }))
    }

    const readInvitation = (event: IcsEvent, previous: IcsEvent | null) => {
        change((current) => fromInvitation(event, previous, current, clock.timeZone))
        setInvited(event.timeZone && !event.allDay ? event.startsAt : null)
    }

    const cancel = () => {
        unsaved.discard(key)
        onCancel()
    }

    const isSameTime = edited !== null && (['date', 'time', 'timeZone'] as const).every((key) => values[key] === saved[key])
    // Si las dos caen en la hora que se repite, vale la de la invitación, que es lo último que dijo la empresa
    const known = [invited, edited && new Date(edited.startsAt)].filter((at) => at !== null)
    const found = findStart(`${values.date}T${values.time}`, values.timeZone, known)
    const isMissing = found?.kind === 'MISSING'

    const save = async (event: FormEvent) => {
        event.preventDefault()
        if (saving.current || !found || isMissing) return
        saving.current = true
        // La fecha puede mover la tarjeta de "Para seguir", también si se carga desde "Enviadas". Los otros datos, no
        const release = await unsaved.confirmLoss(isSameTime ? [] : [{ place: 'follow-up', applicationIds: [applicationId] }], { except: key })
        if (!release) {
            saving.current = false
            return
        }
        const finish = unsaved.saving(key)
        startTransition(async () => {
            let isSaved = false
            const form = {
                startsAt: found.at.toISOString(),
                timeZone: values.timeZone,
                round: Number(values.round),
                durationMinutes: values.duration.trim() ? Number(values.duration) : null,
                platform: values.platform,
                meetingUrl: values.meetingUrl,
                notes: values.notes,
            }
            try {
                const result = edited ? await editInterview(edited.id, form) : await addInterview(applicationId, form)
                isSaved = result.ok
                // Si falla, lo escrito queda: en el formulario o, si la tarjeta se fue, en el aviso de arriba
                if (!result.ok) toast.error(result.message)
                else {
                    const movedToInterview = !edited && result.data !== undefined && result.data.statusChanged
                    toast.success(edited ? 'Entrevista actualizada' : 'Entrevista cargada', {
                        description: movedToInterview ? 'La postulación pasó a "Entrevista".' : undefined,
                    })
                }
            } catch {
                toast.error('No se pudo guardar la entrevista')
            } finally {
                saving.current = false
                finish(isSaved)
                release(isSaved)
                if (isSaved) onSaved()
            }
        })
    }

    return (
        <form onSubmit={save} aria-label={edited ? 'Editar la entrevista' : 'Cargar una entrevista'} className="space-y-4 rounded-md border p-3 text-sm">
            <InvitationReader onRead={readInvitation} />
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Día">{(id) => <Input id={id} type="date" required value={values.date} onChange={set('date')} autoFocus />}</Field>
                <Field label="Hora">{(id) => <Input id={id} type="time" required value={values.time} onChange={set('time')} aria-describedby={statusId} aria-invalid={isMissing} />}</Field>
                <Field label="Esa hora es de">
                    {(id) => (
                        <NativeSelect id={id} required value={values.timeZone} onChange={set('timeZone')} aria-describedby={statusId}>
                            <ZoneOptions localZone={clock.timeZone} selected={values.timeZone} />
                        </NativeSelect>
                    )}
                </Field>
                <Field label="Duración en minutos (opcional)">
                    {(id) => <Input id={id} type="number" min={1} max={LIMITS.interviewDuration} step={1} value={values.duration} onChange={set('duration')} placeholder={String(DEFAULT_DURATION_MINUTES)} />}
                </Field>
            </div>
            <div id={statusId} role="status" className="empty:hidden">
                <TimeSummary found={found} values={values} clock={clock} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Ronda">{(id) => <Input id={id} type="number" required min={1} max={LIMITS.interviewRound} step={1} value={values.round} onChange={set('round')} />}</Field>
                <Field label="Lugar o plataforma (opcional)">
                    {(id) => <Input id={id} value={values.platform} onChange={set('platform')} maxLength={LIMITS.interviewPlatform} placeholder="Meet, Zoom, oficina…" autoComplete="off" />}
                </Field>
                <Field label="Link de la reunión (opcional)" className="sm:col-span-2">
                    {(id) => <Input id={id} inputMode="url" value={values.meetingUrl} onChange={set('meetingUrl')} maxLength={LIMITS.link} placeholder="https://" autoComplete="off" />}
                </Field>
                <Field label="Notas (opcional)" className="sm:col-span-2">
                    {(id) => <Textarea id={id} value={values.notes} onChange={set('notes')} maxLength={LIMITS.interviewNotes} />}
                </Field>
            </div>
            {copy.isOutdated && !busy && (
                <OutdatedNotice
                    saved={describeValues(saved)}
                    onUse={() => {
                        setCopy(startEdit(saved))
                        setInvited(null)
                    }}
                >
                    La entrevista guardada cambió mientras la editabas.
                </OutdatedNotice>
            )}
            <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={busy || isMissing}>
                    {busy ? <Loader2 className="size-4 animate-spin" /> : <CalendarCheck className="size-4" />}
                    {edited ? 'Guardar cambios' : 'Guardar entrevista'}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={cancel} disabled={busy}>
                    Cancelar
                </Button>
            </div>
        </form>
    )
}

/** Qué instante queda: en la hora del usuario y, si es otra, también en la de la empresa. */
function TimeSummary({ found, values, clock }: { found: WallInstant | null; values: Values; clock: Clock }) {
    if (!found) return values.date && values.time && !values.timeZone ? <p>Elegí de qué zona horaria es la hora.</p> : null
    const city = zoneCity(values.timeZone)
    if (found.kind === 'MISSING') {
        return <p className="text-destructive">Las {values.time} no existen ese día en {city}: el reloj se adelanta y las saltea. Elegí otra hora.</p>
    }
    const { here, there } = describeInstant(found.at, clock.timeZone, values.timeZone, clock.now)
    return (
        <p>
            {there ? `Para vos es el ${here} (${there}).` : `Es el ${here}.`}
            {found.kind === 'REPEATED' && ` Ese día el reloj se atrasa en ${city} y esa hora pasa dos veces: queda la primera.`}
            {found.at < clock.now && ' Esa fecha ya pasó.'}
        </p>
    )
}
