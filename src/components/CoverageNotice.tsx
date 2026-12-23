'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { followBoard } from '@/actions/job-search-actions'
import type { Coverage } from '@/lib/ingest/coverage'

/** Por qué la búsqueda no había traído la oferta que se acaba de cargar, con el botón para seguir a la empresa. */
export function CoverageNotice({ title, coverage, onClose }: { title: string; coverage: Coverage; onClose: () => void }) {
    const [busy, setBusy] = useState(false)
    const [followed, setFollowed] = useState(false)
    const [notice, setNotice] = useState('')
    const ref = useRef<HTMLElement>(null)

    // Aparece después de guardar, cuando el usuario está junto al botón, y crece al contestar "Seguir": sin esto puede
    // quedar fuera de la vista
    useEffect(() => {
        ref.current?.scrollIntoView({ block: 'nearest' })
    }, [notice])

    const follow = async (board: string) => {
        if (busy || followed) return
        setBusy(true)
        setNotice('')
        try {
            const result = await followBoard(board)
            if (!result.ok) return void setNotice(result.message)
            setFollowed(true)
            setNotice(
                result.data.enabled
                    ? 'Listo: la próxima búsqueda también la revisa.'
                    : 'Guardada. La búsqueda diaria está desactivada: activala en Cola → "Búsqueda diaria de ofertas".'
            )
        } catch {
            setNotice('No se pudo guardar. Probá de nuevo.')
        } finally {
            setBusy(false)
        }
    }

    return (
        <section ref={ref} aria-label="Por qué la búsqueda no la trajo" className="relative scroll-mb-8 space-y-2 rounded-lg border bg-card p-4 pr-12 text-sm">
            <Button type="button" variant="ghost" size="icon" className="absolute right-2 top-2" onClick={onClose} aria-label="Cerrar el aviso">
                <X className="size-4" aria-hidden />
            </Button>
            <h2 className="break-words font-medium">Por qué la búsqueda no trajo &quot;{title}&quot;</h2>
            <p role="status" className="break-words text-muted-foreground">{coverage.message}</p>
            {coverage.follow && (
                // aria-disabled y no disabled: el foco del teclado queda en el botón que se acaba de tocar
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                    aria-disabled={busy || followed}
                    onClick={() => follow(coverage.follow!)}
                >
                    {busy ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    ) : followed ? (
                        <Check className="size-3.5" aria-hidden />
                    ) : (
                        <Plus className="size-3.5" aria-hidden />
                    )}
                    {followed ? 'Ya la seguís' : 'Seguir'}
                </Button>
            )}
            <p role="status" className={notice ? 'text-muted-foreground' : 'sr-only'}>{notice}</p>
        </section>
    )
}
