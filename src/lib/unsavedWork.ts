// Lo que el usuario está escribiendo en la cola y todavía no guardó. Es un solo registro para "Para seguir" y las
// pestañas de abajo, porque una acción en una puede sacar una tarjeta de la otra. Puro: la pregunta y el aviso los pone
// la pantalla.

/** En qué parte de la página está escrito: qué se puede ir con cada acción depende de eso. */
export type UnsavedPlace = "follow-up" | "queue" | "notice" | "other";
export type UnsavedKind = "draft" | "reply" | "interview" | "contact" | "letter" | "note" | "skip" | "mail";

export interface UnsavedOwner {
    place: UnsavedPlace;
    applicationId: string | null;
    /** Cómo se nombra la postulación en el aviso. */
    name: string | null;
}

export interface UnsavedWork extends UnsavedOwner {
    kind: UnsavedKind;
    /** Lo escrito, para devolvérselo al usuario si la tarjeta se va por un cambio de otro lado. */
    text: string;
}

export interface LossQuestion {
    title: string;
    description: string;
    confirmLabel: string;
}

const FORM_QUESTION: LossQuestion = {
    title: "¿Seguir sin guardar lo que cargaste?",
    description: "Tenés una entrevista o un contacto a medio cargar en esta postulación: lo que escribiste se pierde.",
    confirmLabel: "Seguir igual",
};

/** Qué se pregunta por cada cosa, en el orden en que se nombran. */
export const LOSS_QUESTIONS: Record<UnsavedKind, LossQuestion> = {
    draft: {
        title: "¿Seguir sin copiar lo que editaste?",
        description: "La postulación sale de la lista y el borrador no se guarda: tus cambios se pierden.",
        confirmLabel: "Seguir igual",
    },
    interview: FORM_QUESTION,
    contact: FORM_QUESTION,
    reply: {
        title: "¿Seguir sin guardar el resumen?",
        description: "Editaste el resumen de la respuesta y todavía no lo confirmaste: tus cambios se pierden.",
        confirmLabel: "Seguir igual",
    },
    letter: {
        title: "¿Seguir sin guardar la carta?",
        description: "Editaste la carta de presentación y no la guardaste: tus cambios se pierden.",
        confirmLabel: "Seguir igual",
    },
    note: {
        title: "¿Seguir sin anotar la nota?",
        description: 'Escribiste una nota en "Ya escribí" y no la anotaste: se pierde.',
        confirmLabel: "Seguir igual",
    },
    skip: {
        title: "¿Seguir sin descartarla?",
        description: "Escribiste un detalle para descartarla y no la descartaste: se pierde.",
        confirmLabel: "Seguir igual",
    },
    mail: {
        title: "¿Seguir sin usar el mail que pegaste?",
        description: 'Todavía no tocaste "Reconocer": si lo querés usar, vas a tener que pegarlo de nuevo.',
        confirmLabel: "Seguir igual",
    },
};

const KINDS = Object.keys(LOSS_QUESTIONS) as UnsavedKind[];

/** Cómo se nombra cada cosa dentro de una oración. */
export const WORK_LABELS: Record<UnsavedKind, string> = {
    draft: "el borrador del mensaje",
    interview: "la entrevista que estabas cargando",
    contact: "el contacto que estabas cargando",
    reply: "el resumen de la respuesta",
    letter: "la carta de presentación",
    note: 'la nota de "Ya escribí"',
    skip: "el detalle del descarte",
    mail: "el mail que pegaste",
};

const listFormatter = new Intl.ListFormat("es", { type: "conjunction" });

/** Lo que se puede ir con una acción. Sin `applicationIds`, todo lo de esa parte de la página. */
export interface LossScope {
    place: UnsavedPlace;
    applicationIds?: readonly string[];
}

/** Se llama al terminar la acción, con si salió bien. */
export type FinishAction = (succeeded: boolean) => void;

interface Entry {
    work: UnsavedWork;
    /**
     * Se puede ir sin aviso: "accepted", el usuario aceptó perderlo con una acción que salió bien, y vale hasta la
     * lista nueva; "done", se guardó o lo descartó.
     */
    gone: "accepted" | "done" | null;
    /** Acciones en curso que lo guardan o se lo llevan: si se va antes de la respuesta, no se sabe todavía si se perdió. */
    pending: number;
    left: boolean;
}

interface RegistryOptions {
    ask: (question: LossQuestion & { destructive: boolean }) => Promise<boolean>;
    /** Corre cuando se fue algo escrito sin que el usuario lo aceptara. */
    onLost: (work: UnsavedWork) => void;
}

export function createUnsavedRegistry({ ask, onLost }: RegistryOptions) {
    const entries = new Map<string, Entry>();
    /** Cuántas listas llegaron. */
    let lists = 0;
    let isOpen = true;

    /** Avisa si se fue y no hay motivo para callarlo. El mail pegado no se devuelve: es largo y no lo escribió el usuario. */
    const reportIfLost = ({ left, gone, pending, work }: Entry) => {
        if (left && !gone && pending === 0 && isOpen && work.kind !== "mail") onLost(work);
    };

    /** Empieza una acción sobre lo que hay escrito ahora: lo que se escriba después no es parte de ella. */
    const begin = (entry: Entry, gone: "accepted" | "done"): FinishAction => {
        const { text } = entry.work;
        const listsBefore = lists;
        entry.pending++;
        return (succeeded) => {
            entry.pending--;
            // Si sigue ahí con la lista nueva, la acción no se lo llevó
            const stayed = gone === "accepted" && !entry.left && lists > listsBefore;
            if (succeeded && !stayed && entry.work.text === text) entry.gone = gone;
            reportIfLost(entry);
        };
    };

    return {
        /** Anota lo que hay escrito ahora en `key`; null si no hay nada que se pueda perder. */
        track(key: string, work: UnsavedWork | null) {
            if (!work) return void entries.delete(key);
            const entry = entries.get(key);
            if (!entry) return void entries.set(key, { work, gone: null, pending: 0, left: false });
            if (entry.work.text !== work.text) entry.gone = null;
            entry.work = work;
        },

        /**
         * Pregunta, una sola vez, por todo lo que se perdería en esos lugares. null si el usuario no quiere seguir; si
         * sigue, lo que devuelve se llama al terminar la acción: aceptar vale solo para ella, y si falla se olvida.
         * `except` es lo que se está guardando.
         */
        async confirmLoss(
            scopes: readonly LossScope[],
            { except, questions }: { except?: string; questions?: Partial<Record<UnsavedKind, LossQuestion>> } = {}
        ): Promise<FinishAction | null> {
            const atRisk = [...entries].filter(
                ([key, { work }]) =>
                    key !== except &&
                    scopes.some(({ place, applicationIds }) => work.place === place && (!applicationIds || applicationIds.includes(work.applicationId ?? "")))
            );
            const kinds = KINDS.filter((kind) => atRisk.some(([, { work }]) => work.kind === kind));
            if (kinds.length > 0) {
                const question: LossQuestion =
                    kinds.length === 1
                        ? (questions?.[kinds[0]] ?? LOSS_QUESTIONS[kinds[0]])
                        : {
                              title: "¿Seguir sin guardar lo que escribiste?",
                              description: `Se pierde ${listFormatter.format(kinds.map((kind) => WORK_LABELS[kind]))}.`,
                              confirmLabel: "Seguir igual",
                          };
                if (!(await ask({ ...question, destructive: true }))) return null;
            }
            // Lo que se fue mientras preguntaba ya se avisó
            const finishers = atRisk.filter(([key, entry]) => entries.get(key) === entry).map(([, entry]) => begin(entry, "accepted"));
            return (succeeded) => finishers.forEach((finish) => finish(succeeded));
        },

        /** El usuario lo canceló: se puede ir sin aviso. */
        discard(key: string) {
            const entry = entries.get(key);
            if (entry) entry.gone = "done";
        },

        /** Empieza a guardarse. Lo que devuelve se llama al terminar, con si se guardó. */
        saving(key: string): FinishAction {
            const entry = entries.get(key);
            return entry ? begin(entry, "done") : () => {};
        },

        /** Se fue de la pantalla. */
        leave(key: string) {
            const entry = entries.get(key);
            if (!entry) return;
            entries.delete(key);
            entry.left = true;
            reportIfLost(entry);
        },

        /** Llegó la lista nueva: lo que aceptó perder con la acción anterior y sigue ahí vuelve a contar. */
        settle() {
            lists++;
            for (const entry of entries.values()) if (entry.gone === "accepted") entry.gone = null;
        },

        /** Con la página cerrada no se avisa nada: el usuario se fue a otra. */
        setOpen(open: boolean) {
            isOpen = open;
        },
    };
}

export type UnsavedRegistry = ReturnType<typeof createUnsavedRegistry>;
