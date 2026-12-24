'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { findEmployers, type DeadBoard } from '@/actions/job-search-actions'
import { addBoard, boardKey, followedKeys, linkedBoard, platformLabel, replaceBoard } from '@/lib/ingest/boards'
import type { Employer } from '@/lib/ingest/employers'
import { LIMITS } from '@/lib/validation'

const DEBOUNCE_MS = 250
/** Con menos letras el directorio no devuelve nada: ni se pregunta. */
const MIN_QUERY = 2
const REPOSITORY = 'https://github.com/career-ops-hq/career-ops'

/** Lo último que contestó el servidor, con lo que se le preguntó: una respuesta vieja no se muestra. */
type Answer = { query: string; employers: Employer[] } | { query: string; error: string }

/**
 * Buscador de empresas para seguir y aviso de las que dejaron de responder. Solo escribe en el cuadro de
 * "Empresas a seguir": se guarda con el botón de siempre.
 */
export function EmployerSearch({
    boards,
    onBoardsChange,
    dead,
}: {
    boards: string
    onBoardsChange: (boards: string) => void
    dead: DeadBoard[]
}) {
    const [text, setText] = useState('')
    const [answer, setAnswer] = useState<Answer | null>(null)
    const [notice, setNotice] = useState('')
    const input = useRef<HTMLInputElement>(null)
    const id = useId()

    // Un link pegado se resuelve acá: no se manda al servidor ni se pide
    const link = linkedBoard(text)
    const query = link ? '' : text.trim().slice(0, LIMITS.employerQuery).trim()
    const searching = query.length >= MIN_QUERY

    useEffect(() => {
        if (!searching) return
        let stale = false
        const timer = setTimeout(async () => {
            let next: Answer
            try {
                const result = await findEmployers(query)
                next = result.ok ? { query, employers: result.data } : { query, error: result.message }
            } catch {
                next = { query, error: 'No se pudo buscar. Si se venció tu sesión, volvé a entrar.' }
            }
            if (!stale) setAnswer(next)
        }, DEBOUNCE_MS)
        return () => {
            stale = true
            clearTimeout(timer)
        }
    }, [query, searching])

    const current = searching && answer?.query === query ? answer : null
    const found = current && 'employers' in current ? current.employers : []

    const followed = followedKeys(boards)
    const full = followed.size >= LIMITS.atsBoards
    const results = link?.board
        ? [{ follow: link.board, name: link.board.slice(link.board.indexOf(':') + 1).replace(/@eu$/i, '') }]
        : found

    let status = ''
    if (link && !link.board) status = 'Ese link no es de un portal que podamos leer.'
    else if (searching && !current) status = 'Buscando…'
    else if (current && 'error' in current) status = current.error
    else if (current && found.length === 0) status = 'No está en el directorio. Pegá el link de su página de empleos.'
    // Con resultados a la vista, la cantidad se anuncia solo a los lectores de pantalla
    const count = results.length === 1 ? '1 resultado' : `${results.length} resultados`

    const follow = (board: string) => {
        if (full || followed.has(boardKey(board))) return
        onBoardsChange(addBoard(boards, board))
        setNotice(`Sumaste ${board}. Falta guardar.`)
    }

    const swap = (old: string, board: string) => {
        onBoardsChange(replaceBoard(boards, old, board))
        setNotice(`Cambiaste ${old} por ${board}. Falta guardar.`)
        // El aviso y su botón desaparecen: que el foco no se pierda
        input.current?.focus()
    }

    return (
        <div className="space-y-2">
            {dead
                .filter(({ board }) => followed.has(boardKey(board)))
                .map(({ board, alternatives }) => {
                    const options = alternatives.filter((employer) => !followed.has(boardKey(employer.follow)))
                    return (
                        <div key={board} className="space-y-2 rounded-md border border-destructive/50 p-3 text-sm">
                            <p className="flex items-start gap-2">
                                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                                <span className="min-w-0 break-words">
                                    <span className="font-mono">{board}</span>: Ya no responde en {platformLabel(board)}
                                </span>
                            </p>
                            {options.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                    {options.map((employer) => (
                                        <Button
                                            key={employer.follow}
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            className="h-auto min-h-8 whitespace-normal py-1 text-left"
                                            aria-label={`Cambiar a ${employer.name} en ${platformLabel(employer.follow)} (${employer.follow}), en lugar de ${board}`}
                                            onClick={() => swap(board, employer.follow)}
                                        >
                                            Cambiar a {employer.name} · {platformLabel(employer.follow)}
                                        </Button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )
                })}

            <Label htmlFor={id}>Buscá una empresa</Label>
            <Input
                ref={input}
                id={id}
                type="search"
                value={text}
                onChange={(event) => {
                    setText(event.target.value)
                    setNotice('')
                }}
                placeholder="Nombre o link de empleos"
                autoComplete="off"
                aria-describedby={`${id}-attribution`}
            />
            <p id={`${id}-attribution`} className="text-xs text-muted-foreground">
                Employer registry by the career-ops contributors,{' '}
                <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer" className="underline">
                    CC BY 4.0
                </a>
                ,{' '}
                <a href={REPOSITORY} target="_blank" rel="noopener noreferrer" className="break-all underline">
                    {REPOSITORY}
                </a>
            </p>

            <p role="status" className={status ? 'text-sm text-muted-foreground' : 'sr-only'}>
                {status || (results.length > 0 ? count : '')}
            </p>
            {results.length > 0 && (
                <ul aria-label="Empresas encontradas" className="divide-y rounded-md border">
                    {results.map((employer) => {
                        const platform = platformLabel(employer.follow)
                        const following = followed.has(boardKey(employer.follow))
                        const blocked = following || full
                        // Dos empresas que se ven iguales se distinguen por lo que se va a seguir
                        const repeated = results.filter((other) => other.name === employer.name && platformLabel(other.follow) === platform).length > 1
                        const what = `${employer.name} en ${platform}${repeated ? ` (${employer.follow})` : ''}`
                        return (
                            <li key={employer.follow} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                                <span className="min-w-0 break-words">
                                    {employer.name} · {platform}
                                    {repeated && <span className="ml-2 font-mono text-xs text-muted-foreground">{employer.follow}</span>}
                                </span>
                                {/* aria-disabled y no disabled: el foco del teclado queda en el botón que se acaba de tocar */}
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                                    aria-disabled={blocked}
                                    aria-label={
                                        following
                                            ? `Ya la seguís: ${what}`
                                            : full
                                              ? `Ya seguís ${LIMITS.atsBoards} empresas: no se puede sumar ${what}`
                                              : `Seguir ${what}`
                                    }
                                    onClick={() => follow(employer.follow)}
                                >
                                    {following ? (
                                        'Ya la seguís'
                                    ) : full ? (
                                        `Ya seguís ${LIMITS.atsBoards} empresas`
                                    ) : (
                                        <>
                                            <Plus className="size-3.5" aria-hidden />
                                            Seguir
                                        </>
                                    )}
                                </Button>
                            </li>
                        )
                    })}
                </ul>
            )}
            <p role="status" className={notice ? 'text-xs text-muted-foreground' : 'sr-only'}>
                {notice}
            </p>
        </div>
    )
}
