import "server-only";

import type { PostingRef } from "./boards";
import { otherSpelling } from "./employers";
import { HttpError, getJsonFrom, getText, parseAtsBoard, type AtsSource } from "./sources";

// Si una publicación de un ATS sigue abierta, preguntándole a la API del portal. Dar por cerrada una que sigue viva
// es peor que dejar una muerta: CLOSED sale solo de una respuesta que lo dice; lo demás es UNKNOWN. Las reglas por
// portal parten de career-ops (MIT, ver THIRD_PARTY_NOTICES.md) y de respuestas reales (./fixtures/liveness.json).

export { postingKey, postingRefFromUrl, postingRefsOf, type PostingRef } from "./boards";

export type Liveness = "OPEN" | "CLOSED" | "UNKNOWN";

export interface Inspection {
    liveness: Liveness;
    /** El portal contestó 429 o ya no quedan pedidos para él: hay que dejar de pedirle, y de esta oferta no se supo nada. */
    throttled: boolean;
}

export interface InspectOptions {
    signal?: AbortSignal;
    /** Se llama antes de cada pedido; con false no sale. */
    takeRequest?: () => boolean;
}

class NoRequestsLeft extends Error {}

/** Lee la respuesta de una API. Una publicación que no está da `gone` si `saysGone` reconoce lo que dice el portal. */
async function read(
    url: string,
    { signal, takeRequest }: InspectOptions,
    judge: (body: Record<string, unknown>) => Liveness,
    saysGone?: (body: string) => boolean
): Promise<Liveness> {
    if (takeRequest?.() === false) throw new NoRequestsLeft();
    try {
        const body = await getJsonFrom(url, signal);
        return body && typeof body === "object" ? judge(body as Record<string, unknown>) : "UNKNOWN";
    } catch (error) {
        // Un 404 lo da también un portal caído, mudado o un intermediario: es prueba solo si contestó la dirección que
        // se pidió y con el texto que usa ese portal
        if (error instanceof HttpError && isGone(error) && saysGone?.(error.body)) return "CLOSED";
        throw error;
    }
}

const isGone = (error: HttpError) => (error.status === 404 || error.status === 410) && !error.redirected;

/** El cuerpo es un JSON con ese `error`. */
const jsonError = (message: string) => (body: string) => {
    try {
        return JSON.parse(body)?.error === message;
    } catch {
        return false;
    }
};

/**
 * Pregunta con la empresa escrita como en el link y, si así no está, como la tiene el directorio: hay ATS que
 * distinguen mayúsculas. CLOSED solo si no está con ninguna de las dos y se sabe que no hay más.
 */
async function withSpellings(ref: PostingRef, ask: (board: string) => Promise<Liveness>): Promise<Liveness> {
    const liveness = await ask(ref.board);
    if (liveness !== "CLOSED") return liveness;
    const board = parseAtsBoard(`${ref.source}:${ref.board}`);
    const other = board ? await otherSpelling(board) : undefined;
    if (other === undefined) return "UNKNOWN";
    return other ? ask(other.board) : liveness;
}

function checkGreenhouse(ref: PostingRef, opts: InspectOptions): Promise<Liveness> {
    return withSpellings(ref, (board) =>
        read(
            `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${ref.id}`,
            opts,
            ({ id }) => (String(id) === ref.id ? "OPEN" : "UNKNOWN"),
            jsonError("Job not found")
        )
    );
}

/**
 * La API de Lever también da 404 por los avisos confidenciales, que siguen abiertos en su página: sin el 404 de la
 * página no se sabe. De la página no se mira el texto: no tiene uno conocido, y la API ya dijo que no está.
 */
function checkLever(ref: PostingRef, opts: InspectOptions): Promise<Liveness> {
    return withSpellings(ref, async (board) => {
        const region = /@eu$/i.test(board) ? "eu." : "";
        const path = `${encodeURIComponent(board.replace(/@eu$/i, ""))}/${ref.id}`;
        const listed = await read(
            `https://api.${region}lever.co/v0/postings/${path}`,
            opts,
            ({ id }) => (id === ref.id ? "OPEN" : "UNKNOWN"),
            jsonError("Document not found")
        );
        if (listed !== "CLOSED") return listed;
        try {
            await getText(`https://jobs.${region}lever.co/${path}`, opts.signal);
            return "UNKNOWN";
        } catch (error) {
            if (error instanceof HttpError && error.status === 404 && !error.redirected) return "CLOSED";
            throw error;
        }
    });
}

/** De los estados solo se conoce "published"; una que se cerró da 404. */
function checkWorkable(ref: PostingRef, opts: InspectOptions): Promise<Liveness> {
    return withSpellings(ref, (board) =>
        read(
            `https://apply.workable.com/api/v2/accounts/${encodeURIComponent(board)}/jobs/${ref.id}`,
            opts,
            ({ state }) => (state === "published" ? "OPEN" : "UNKNOWN"),
            (body) => body.trim() === "Job not found"
        )
    );
}

/** SmartRecruiters contesta 400 a un id que no conoce: lo único que dice que se cerró es `active: false`. */
function checkSmartRecruiters(ref: PostingRef, opts: InspectOptions): Promise<Liveness> {
    return read(
        `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(ref.board)}/postings/${ref.id}`,
        opts,
        ({ id, uuid, active }) => {
            if ((id !== ref.id && uuid !== ref.id) || typeof active !== "boolean") return "UNKNOWN";
            return active ? "OPEN" : "CLOSED";
        }
    );
}

/**
 * Ashby solo da la lista de la empresa, y una publicación no listada sigue abierta por su link: nunca se sabe que
 * se cerró. Tampoco si no hay lista: hay empresas que tienen esa API apagada.
 */
function checkAshby(ref: PostingRef, opts: InspectOptions): Promise<Liveness> {
    return read(
        `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(ref.board)}`,
        opts,
        ({ jobs }) => (Array.isArray(jobs) && jobs.some((job) => job?.id === ref.id && job.isListed !== false) ? "OPEN" : "UNKNOWN")
    );
}

const CHECKS: Partial<Record<AtsSource, (ref: PostingRef, opts: InspectOptions) => Promise<Liveness>>> = {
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

/** Si un aviso sigue publicado. Nunca tira: si el portal falla, tarda o contesta algo raro, UNKNOWN. */
export async function inspectPosting(ref: PostingRef, opts: InspectOptions = {}): Promise<Inspection> {
    const { signal } = opts;
    const check = CHECKS[ref.source];
    if (!check || signal?.aborted) return { liveness: "UNKNOWN", throttled: false };
    const answer = check(ref, opts).then(
        (liveness): Inspection => ({ liveness, throttled: false }),
        (error): Inspection => ({
            liveness: "UNKNOWN",
            throttled: error instanceof NoRequestsLeft || (error instanceof HttpError && error.status === 429),
        })
    );
    if (!signal) return answer;
    return Promise.race([answer, cutOff(signal).then((): Inspection => ({ liveness: "UNKNOWN", throttled: false }))]);
}

/** Los avisos de una oferta, de a uno: está cerrada solo si lo están todos. El primero que no lo está decide. */
export async function inspectAll(refs: PostingRef[], inspect: (ref: PostingRef) => Promise<Inspection>): Promise<Inspection> {
    let result: Inspection = { liveness: "UNKNOWN", throttled: false };
    for (const ref of refs) {
        result = await inspect(ref);
        if (result.liveness !== "CLOSED") break;
    }
    return result;
}

/** Si una oferta sigue publicada, por sus avisos (postingRefsOf). Nunca tira. */
export async function checkPosting(refs: PostingRef[], signal?: AbortSignal): Promise<Liveness> {
    return (await inspectAll(refs, (ref) => inspectPosting(ref, { signal }))).liveness;
}
