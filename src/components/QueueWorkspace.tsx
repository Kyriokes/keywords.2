'use client'

import { createContext, useContext, useEffect, useId, useLayoutEffect, useState, type ReactNode } from 'react'
import { Copy, TriangleAlert, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { Textarea } from '@/components/ui/textarea'
import { createUnsavedRegistry, type UnsavedKind, type UnsavedRegistry, type UnsavedWork } from '@/lib/unsavedWork'
import { LoadedAtContext } from '@/lib/useClock'

const UnsavedContext = createContext<UnsavedRegistry | null>(null)

/** El registro de lo que está a medio escribir en toda la página. */
export function useUnsaved(): UnsavedRegistry {
    const registry = useContext(UnsavedContext)
    if (!registry) throw new Error('Falta QueueWorkspace')
    return registry
}

/** Anota lo que hay escrito en este componente; null si no hay nada que se pueda perder. Devuelve con qué nombre quedó. */
export function useUnsavedWork(work: UnsavedWork | null): string {
    const registry = useUnsaved()
    const key = useId()
    // Sin dependencias: cuenta lo que hay escrito en este momento
    useEffect(() => registry.track(key, work))
    useEffect(() => () => registry.leave(key), [registry, key])
    return key
}

const LOST_LABELS: Record<UnsavedKind, string> = {
    draft: 'el borrador del mensaje',
    reply: 'el resumen de la respuesta',
    interview: 'la entrevista que estabas cargando',
    contact: 'el contacto que estabas cargando',
    letter: 'la carta de presentación',
}

interface LostWork {
    id: number
    work: UnsavedWork
}

/** Lo que quedó sin guardar en una tarjeta que ya no está donde estaba. Se queda hasta que el usuario lo cierra. */
function LostWorkNotice({ work, onClose }: { work: UnsavedWork; onClose: () => void }) {
    const titleId = useId()

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(work.text)
            toast.success('Copiado')
        } catch {
            toast.error('No se pudo copiar, seleccioná el texto a mano')
        }
    }

    return (
        <section aria-labelledby={titleId} className="space-y-3 rounded-lg border bg-card p-4 text-sm text-card-foreground shadow-sm">
            <p id={titleId} className="flex gap-2 font-medium">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-yellow-600" />
                <span className="min-w-0 break-words">
                    Quedó sin guardar {LOST_LABELS[work.kind]}
                    {work.name && ` de ${work.name}`}
                </span>
            </p>
            <p className="text-muted-foreground">La postulación cambió mientras escribías. Copialo antes de cerrar: después no se puede recuperar.</p>
            <Textarea value={work.text} readOnly aria-labelledby={titleId} className="max-h-60" />
            <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={copy}>
                    <Copy className="size-4" />
                    Copiar
                </Button>
                <Button size="sm" variant="ghost" onClick={onClose}>
                    <X className="size-4" />
                    Cerrar
                </Button>
            </div>
        </section>
    )
}

/**
 * Lo que comparten las secciones de la cola: cuándo llegaron los datos y qué está a medio escribir. Si una tarjeta se va
 * con algo escrito por un cambio que el usuario no hizo ahí, se lo devuelve arriba de todo.
 */
export function QueueWorkspace({ loadedAt, children }: { loadedAt: string; children: ReactNode }) {
    const [lost, setLost] = useState<LostWork[]>([])
    const regionId = useId()
    const focusRegion = () => document.getElementById(regionId)?.focus()
    const [registry] = useState(() => {
        let count = 0
        return createUnsavedRegistry({
            ask: confirmAction,
            onLost: (work) => {
                const id = ++count
                setLost((current) => [...current, { id, work }])
                toast.warning(`Quedó sin guardar ${LOST_LABELS[work.kind]}`, {
                    description: 'La postulación cambió mientras escribías. El texto está arriba en esta página.',
                    action: { label: 'Ver', onClick: focusRegion },
                })
            },
        })
    })

    // Al salir de la página, antes de que se vayan las tarjetas: los efectos de layout se limpian primero
    useLayoutEffect(() => {
        registry.setOpen(true)
        return () => registry.setOpen(false)
    }, [registry])

    // Después de que se fueron las tarjetas que no están en la lista nueva
    useEffect(() => registry.settle(), [registry, loadedAt])

    const close = (id: number) => {
        setLost((current) => current.filter((entry) => entry.id !== id))
        focusRegion()
    }

    return (
        <UnsavedContext value={registry}>
            <LoadedAtContext value={loadedAt}>
                <div id={regionId} tabIndex={-1} className="scroll-mt-24 space-y-3 outline-none empty:sr-only">
                    {lost.map(({ id, work }) => (
                        <LostWorkNotice key={id} work={work} onClose={() => close(id)} />
                    ))}
                </div>
                {children}
            </LoadedAtContext>
        </UnsavedContext>
    )
}
