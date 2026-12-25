'use client'

import { useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { confirmAction } from '@/components/ui/confirm-dialog'
import { isEdited, receive, startEdit } from '@/lib/editedCopy'

/**
 * La copia que se edita de `incoming`, lo guardado según la página. Si cambia en otro lado, se toma lo nuevo; con algo a
 * medio escribir se conserva y queda `isOutdated`. `isNew`: todavía no hay nada guardado, y los valores de entrada solo
 * importan mientras no se tocó nada.
 */
export function useEditedCopy<T>(incoming: T, same: (a: T, b: T) => boolean, { isNew = false } = {}) {
    const [copy, setCopy] = useState(() => startEdit(incoming))
    const next = isNew && isEdited(copy, same) ? copy : receive(copy, incoming, same)
    if (next !== copy) setCopy(next)
    return [copy, setCopy] as const
}

interface OutdatedNoticeProps {
    children: string
    saved: string
    onUse: () => void
    /** El usuario borró todo lo que había: no hay nada suyo para guardar ni para perder. */
    isBlank?: boolean
}

/** Lo guardado cambió con algo a medio escribir: se puede mirar y tomar antes de pisarlo. */
export function OutdatedNotice({ children, saved, onUse, isBlank = false }: OutdatedNoticeProps) {
    const takeSaved = async () => {
        if (isBlank) return onUse()
        const confirmed = await confirmAction({
            title: '¿Usar lo guardado?',
            description: 'Reemplaza lo que estás escribiendo: tus cambios se pierden.',
            confirmLabel: 'Usar lo guardado',
            destructive: true,
        })
        if (confirmed) onUse()
    }

    return (
        <div className="space-y-2 rounded bg-yellow-500/10 p-2">
            <p role="alert" className="flex gap-2 text-yellow-600">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 break-words">{children} {isBlank ? 'Acá no quedó nada escrito, y vacío no se guarda: sigue valiendo lo guardado.' : 'Si guardás, queda lo tuyo.'}</span>
            </p>
            <details>
                <summary className="cursor-pointer font-medium">Ver lo guardado</summary>
                <p className="mt-2 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-md border bg-card p-3 text-card-foreground">
                    {saved || 'Ya no hay nada guardado.'}
                </p>
            </details>
            <Button type="button" size="sm" variant="outline" onClick={takeSaved}>
                Usar lo guardado
            </Button>
        </div>
    )
}
