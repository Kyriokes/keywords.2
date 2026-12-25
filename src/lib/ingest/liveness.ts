import "server-only";

import type { PostingRef } from "./boards";
import { otherSpelling } from "./employers";
import { HttpError, getJsonFrom, getText, parseAtsBoard, type AtsSource } from "./sources";

// Si una publicación de un ATS sigue abierta, preguntándole a la API del portal. Dar por cerrada una que sigue viva
// es peor que dejar una muerta: CLOSED sale solo de una respuesta que lo dice; lo demás es UNKNOWN. Las reglas por
// portal parten de career-ops (MIT, ver THIRD_PARTY_NOTICES.md) y de respuestas reales (./fixtures/liveness.json).

export { postingRefFromUrl, postingRefOf, type PostingRef } from "./boards";

export type Liveness = "OPEN" | "CLOSED" | "UNKNOWN";

export interface Inspection {
    liveness: Liveness;
    /** El portal contestó 429: hay que dejar de pedirle. */
    throttled: boolean;
}

/** Lee la respuesta de una API. Una publicación que no está da `gone`; cualquier otro error sigue de largo. */
async function read(url: string, signal: AbortSignal | undefined, judge: (body: Record<string, unknown>) => Liveness, gone: Liveness): Promise<Liveness> {
    try {
        const body = await getJsonFrom(url, signal);
        return body && typeof body === "object" ? judge(body as Record<string, unknown>) : "UNKNOWN";
    } catch (error) {
        if (isGone(error)) return gone;
        throw error;
    }
}

const isGone = (error: unknown) => error instanceof HttpError && (error.status === 404 || error.status === 410);

/**
 * Pregunta con la empresa escrita como en el link y, si así no está, como la tiene el directorio: hay ATS que
 * distinguen mayúsculas. CLOSED solo si no está con ninguna de las dos.
 */
async function withSpellings(ref: PostingRef, ask: (board: string) => Promise<Liveness>): Promise<Liveness> {
    const liveness = await ask(ref.board);
    if (liveness !== "CLOSED") return liveness;
    const board = parseAtsBoard(`${ref.source}:${ref.board}`);
    const other = board && (await otherSpelling(board));
    return other ? ask(other.board) : liveness;
}

function checkGreenhouse(ref: PostingRef, signal?: AbortSignal): Promise<Liveness> {
    return withSpellings(ref, (board) =>
        read(
            `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${ref.id}`,
            signal,
            ({ id }) => (String(id) === ref.id ? "OPEN" : "UNKNOWN"),
            "CLOSED"
        )
    );
}

/**
 * La API de Lever también da 404 por los avisos confidenciales, que siguen abiertos en su página: sin el 404 de la
 * página no se sabe.
 */
function checkLever(ref: PostingRef, signal?: AbortSignal): Promise<Liveness> {
    return withSpellings(ref, async (board) => {
        const region = /@eu$/i.test(board) ? "eu." : "";
        const path = `${encodeURIComponent(board.replace(/@eu$/i, ""))}/${ref.id}`;
        const listed = await read(
            `https://api.${region}lever.co/v0/postings/${path}`,
            signal,
            ({ id }) => (id === ref.id ? "OPEN" : "UNKNOWN"),
            "CLOSED"
        );
        if (listed !== "CLOSED") return listed;
        try {
            await getText(`https://jobs.${region}lever.co/${path}`, signal);
            return "UNKNOWN";
        } catch (error) {
            if (isGone(error)) return "CLOSED";
            throw error;
        }
    });
}

/** De los estados solo se conoce "published"; una que se cerró da 404. */
function checkWorkable(ref: PostingRef, signal?: AbortSignal): Promise<Liveness> {
    return withSpellings(ref, (board) =>
        read(
            `https://apply.workable.com/api/v2/accounts/${encodeURIComponent(board)}/jobs/${ref.id}`,
            signal,
            ({ state }) => (state === "published" ? "OPEN" : "UNKNOWN"),
            "CLOSED"
        )
    );
}

/** SmartRecruiters contesta 400 a un id que no conoce: lo único que dice que se cerró es `active: false`. */
function checkSmartRecruiters(ref: PostingRef, signal?: AbortSignal): Promise<Liveness> {
    return read(
        `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(ref.board)}/postings/${ref.id}`,
        signal,
        ({ id, uuid, active }) => {
            if ((id !== ref.id && uuid !== ref.id) || typeof active !== "boolean") return "UNKNOWN";
            return active ? "OPEN" : "CLOSED";
        },
        "UNKNOWN"
    );
}

/**
 * Ashby solo da la lista de la empresa, y una publicación no listada sigue abierta por su link: nunca se sabe que
 * se cerró. Tampoco si no hay lista: hay empresas que tienen esa API apagada.
 */
function checkAshby(ref: PostingRef, signal?: AbortSignal): Promise<Liveness> {
    return read(
        `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(ref.board)}`,
        signal,
        ({ jobs }) => (Array.isArray(jobs) && jobs.some((job) => job?.id === ref.id && job.isListed !== false) ? "OPEN" : "UNKNOWN"),
        "UNKNOWN"
    );
}

const CHECKS: Partial<Record<AtsSource, (ref: PostingRef, signal?: AbortSignal) => Promise<Liveness>>> = {
    greenhouse: checkGreenhouse,
    lever: checkLever,
    workable: checkWorkable,
    smartrecruiters: checkSmartRecruiters,
    ashby: checkAshby,
};

/** Se resuelve cuando `signal` se corta, aunque un pedido siga esperando su turno para salir. */
const cutOff = (signal: AbortSignal) =>
    new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
    });

/** Como checkPosting, y además dice si el portal pidió que se le pida menos. Nunca tira. */
export async function inspectPosting(ref: PostingRef, signal?: AbortSignal): Promise<Inspection> {
    const check = CHECKS[ref.source];
    if (!check || signal?.aborted) return { liveness: "UNKNOWN", throttled: false };
    const answer = check(ref, signal).then(
        (liveness): Inspection => ({ liveness, throttled: false }),
        (error): Inspection => ({ liveness: "UNKNOWN", throttled: error instanceof HttpError && error.status === 429 })
    );
    if (!signal) return answer;
    return Promise.race([answer, cutOff(signal).then((): Inspection => ({ liveness: "UNKNOWN", throttled: false }))]);
}

/** Si la publicación sigue abierta. Nunca tira: si el portal falla, tarda o contesta algo raro, UNKNOWN. */
export async function checkPosting(ref: PostingRef, signal?: AbortSignal): Promise<Liveness> {
    return (await inspectPosting(ref, signal)).liveness;
}
