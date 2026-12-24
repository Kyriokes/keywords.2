'use client'

import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from 'react'
import { Loader2, Pencil, Trash2, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { addContact, editContact, moveContact, removeContact } from '@/actions/interview-actions'
import { CONTACT_ROLE_LABELS, type ContactItem } from '@/lib/applications/interview'
import { CONTACT_ROLES, type ContactRole } from '@/lib/applications/interviewKinds'
import type { SavedContact } from '@/lib/applications/interviewRecord'
import { LIMITS } from '@/lib/validation'

const roleOf = (role: string): ContactRole => CONTACT_ROLES.find((known) => known === role) ?? 'OTHER'

interface ContactFormProps {
    /** En qué postulación se carga; null al editar uno que quedó sin postulación. */
    applicationId: string | null
    company: string | null
    edited: ContactItem | null
    onDirtyChange: (isDirty: boolean) => void
    onClose: () => void
}

function ContactForm({ applicationId, company, edited, onDirtyChange, onClose }: ContactFormProps) {
    const [initial] = useState(() => ({ name: edited?.name ?? '', company: edited?.company ?? company ?? '', email: edited?.email ?? '', role: roleOf(edited?.role ?? 'RECRUITER') }))
    const [values, setValues] = useState(initial)
    const [repeated, setRepeated] = useState<SavedContact['repeated']>(null)
    const [busy, startTransition] = useTransition()
    const saving = useRef(false)
    const id = useId()
    const isDirty = (Object.keys(initial) as (keyof typeof initial)[]).some((key) => values[key] !== initial[key])

    useEffect(() => {
        onDirtyChange(isDirty)
        return () => onDirtyChange(false)
    }, [isDirty, onDirtyChange])

    const set = (change: Partial<typeof initial>) => {
        setValues((current) => ({ ...current, ...change }))
        setRepeated(null)
    }

    const run = (action: () => Promise<void>) => {
        if (saving.current) return
        saving.current = true
        startTransition(async () => {
            try {
                await action()
            } catch {
                toast.error('No se pudo guardar el contacto')
            } finally {
                saving.current = false
            }
        })
    }

    const save = (allowRepeated: boolean) =>
        run(async () => {
            const result = edited ? await editContact(edited.id, values, allowRepeated) : applicationId ? await addContact(applicationId, values, allowRepeated) : null
            if (!result) return
            if (!result.ok) return void toast.error(result.message)
            if (result.data.repeated) return setRepeated(result.data.repeated)
            toast.success(edited ? 'Contacto actualizado' : 'Contacto guardado')
            onClose()
        })

    const takeExisting = (existingId: string, target: string) =>
        run(async () => {
            const result = await moveContact(existingId, target)
            if (!result.ok) return void toast.error(result.message)
            toast.success('Listo: el contacto quedó en esta postulación')
            onClose()
        })

    const submit = (event: FormEvent) => {
        event.preventDefault()
        save(false)
    }

    const isHere = repeated !== null && repeated.applicationId === applicationId
    return (
        <form onSubmit={submit} aria-label={edited ? `Editar a ${edited.name}` : 'Agregar un contacto'} className="space-y-3 rounded-md border p-3">
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                    <Label htmlFor={`${id}-name`}>Nombre</Label>
                    <Input id={`${id}-name`} required value={values.name} onChange={(event) => set({ name: event.target.value })} maxLength={LIMITS.contactName} autoComplete="off" autoFocus />
                </div>
                <div className="space-y-2">
                    <Label htmlFor={`${id}-email`}>Mail (opcional)</Label>
                    <Input id={`${id}-email`} type="email" value={values.email} onChange={(event) => set({ email: event.target.value })} maxLength={LIMITS.contactEmail} autoComplete="off" />
                </div>
                <div className="space-y-2">
                    <Label htmlFor={`${id}-company`}>Empresa</Label>
                    <Input id={`${id}-company`} required value={values.company} onChange={(event) => set({ company: event.target.value })} maxLength={LIMITS.company} autoComplete="off" />
                </div>
                <div className="space-y-2">
                    <Label htmlFor={`${id}-role`}>Qué hace</Label>
                    <NativeSelect id={`${id}-role`} value={values.role} onChange={(event) => set({ role: roleOf(event.target.value) })}>
                        {CONTACT_ROLES.map((role) => (
                            <option key={role} value={role}>{CONTACT_ROLE_LABELS[role]}</option>
                        ))}
                    </NativeSelect>
                </div>
            </div>
            <div role="status">
                {repeated && (
                    <div className="space-y-2 rounded bg-yellow-500/10 p-2">
                        <p className="break-words">
                            Ya tenés ese mail en {values.company}: {repeated.name}
                            {isHere ? ', en esta postulación.' : repeated.jobTitle ? `, en ${repeated.jobTitle}. Si lo usás acá, deja de figurar ahí.` : ', sin postulación.'}
                        </p>
                        <div className="flex flex-wrap gap-2">
                            {!edited && !isHere && applicationId && (
                                <Button type="button" size="sm" onClick={() => takeExisting(repeated.id, applicationId)} disabled={busy}>
                                    Usar el que ya está
                                </Button>
                            )}
                            <Button type="button" size="sm" variant="outline" onClick={() => save(true)} disabled={busy}>
                                Guardar este también
                            </Button>
                        </div>
                    </div>
                )}
            </div>
            <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={busy}>
                    {busy && <Loader2 className="size-4 animate-spin" />}
                    Guardar contacto
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={busy}>
                    Cancelar
                </Button>
            </div>
        </form>
    )
}

interface ContactListProps {
    contacts: ContactItem[]
    applicationId: string | null
    company: string | null
    onDirtyChange: (isDirty: boolean) => void
}

/** Los contactos de una postulación. Solo lo que escribió el usuario: nada se saca de un mail ni de una invitación. */
export function ContactList({ contacts, applicationId, company, onDirtyChange }: ContactListProps) {
    /** El id del que se edita, o "new". */
    const [open, setOpen] = useState<string | null>(null)
    const [busy, startTransition] = useTransition()
    const rootRef = useRef<HTMLDivElement>(null)

    // El foco no se pierde con el formulario: vuelve al botón que lo abrió, o al de agregar si ese ya no está
    const close = () => {
        const opener = open
        setOpen(null)
        requestAnimationFrame(() => {
            const find = (name: string) => rootRef.current?.querySelector<HTMLButtonElement>(`[data-contact="${name}"]`)
            ;((opener && find(opener)) || find('new'))?.focus()
        })
    }

    const remove = async (contact: ContactItem) => {
        const confirmed = await confirmAction({ title: `¿Borrar a ${contact.name}?`, description: 'Se borra de tus contactos.', confirmLabel: 'Borrar', destructive: true })
        if (!confirmed) return
        startTransition(async () => {
            try {
                const result = await removeContact(contact.id)
                if (result.ok) toast.success('Contacto borrado')
                else toast.error(result.message)
                rootRef.current?.focus()
            } catch {
                toast.error('No se pudo borrar el contacto')
            }
        })
    }

    return (
        <div ref={rootRef} tabIndex={-1} className="space-y-3 outline-none">
            {contacts.length > 0 && (
                <ul className="space-y-3">
                    {contacts.map((contact) =>
                        open === contact.id ? (
                            <li key={contact.id}>
                                <ContactForm applicationId={applicationId} company={company} edited={contact} onDirtyChange={onDirtyChange} onClose={close} />
                            </li>
                        ) : (
                            <li key={contact.id} className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0 flex-1 basis-48">
                                    <p className="break-words font-medium">{contact.name}</p>
                                    <p className="break-words text-muted-foreground">
                                        {CONTACT_ROLE_LABELS[roleOf(contact.role)]}
                                        {contact.company !== company && ` · ${contact.company}`}
                                    </p>
                                    {contact.email && <p className="break-all">{contact.email}</p>}
                                </div>
                                <div className="flex gap-1">
                                    <Button size="icon-sm" variant="ghost" data-contact={contact.id} aria-label={`Editar a ${contact.name}`} onClick={() => setOpen(contact.id)} disabled={busy || open !== null}>
                                        <Pencil className="size-4" />
                                    </Button>
                                    <Button size="icon-sm" variant="ghost" aria-label={`Borrar a ${contact.name}`} onClick={() => remove(contact)} disabled={busy || open !== null}>
                                        <Trash2 className="size-4" />
                                    </Button>
                                </div>
                            </li>
                        )
                    )}
                </ul>
            )}
            {applicationId !== null &&
                (open === 'new' ? (
                    <ContactForm applicationId={applicationId} company={company} edited={null} onDirtyChange={onDirtyChange} onClose={close} />
                ) : (
                    <Button size="sm" variant="outline" data-contact="new" onClick={() => setOpen('new')} disabled={busy || open !== null}>
                        <UserPlus className="size-4" />
                        Agregar contacto
                    </Button>
                ))}
        </div>
    )
}

const ignoreDirty = () => {}

/** Los que quedaron de postulaciones borradas: sin esto no habría dónde verlos ni borrarlos. */
export function LooseContacts({ contacts }: { contacts: ContactItem[] }) {
    if (contacts.length === 0) return null
    return (
        <details className="rounded-lg border p-4 text-sm">
            <summary className="cursor-pointer font-medium">Contactos sin postulación ({contacts.length})</summary>
            <div className="mt-4 space-y-3">
                <p className="text-muted-foreground">Quedaron de postulaciones que borraste.</p>
                <ContactList contacts={contacts} applicationId={null} company={null} onDirtyChange={ignoreDirty} />
            </div>
        </details>
    )
}
