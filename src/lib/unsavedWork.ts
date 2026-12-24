// Lo que el usuario está escribiendo en la cola y todavía no guardó. Es un solo registro para "Para seguir" y las
// pestañas de abajo, porque una acción en una puede sacar una tarjeta de la otra. Puro: la pregunta y el aviso los pone
// la pantalla.

/** En qué parte de la página está escrito: qué se puede ir con cada acción depende de eso. */
export type UnsavedPlace = "follow-up" | "queue" | "notice" | "other";
export type UnsavedKind = "draft" | "reply" | "interview" | "contact" | "letter";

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

/** Qué se pregunta por cada cosa, en el orden en que se pregunta. */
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
};

const KINDS = Object.keys(LOSS_QUESTIONS) as UnsavedKind[];

interface Entry {
    work: UnsavedWork;
    /** El usuario aceptó perder este texto, o lo descartó. */
    accepted: boolean;
    /** Se está guardando: si se va antes de la respuesta, no se sabe todavía si se perdió. */
    saving: boolean;
    left: boolean;
}

interface RegistryOptions {
    ask: (question: LossQuestion & { destructive: boolean }) => Promise<boolean>;
    /** Corre cuando se fue algo escrito sin que el usuario lo aceptara. */
    onLost: (work: UnsavedWork) => void;
}

export function createUnsavedRegistry({ ask, onLost }: RegistryOptions) {
    const entries = new Map<string, Entry>();
    let isOpen = true;

    const report = (work: UnsavedWork) => {
        if (isOpen) onLost(work);
    };

    return {
        /** Anota lo que hay escrito ahora en `key`; null si no hay nada que se pueda perder. */
        track(key: string, work: UnsavedWork | null) {
            if (!work) return void entries.delete(key);
            const entry = entries.get(key);
            if (!entry) return void entries.set(key, { work, accepted: false, saving: false, left: false });
            // Aceptó perder lo que había, no lo que escribió después
            if (entry.work.text !== work.text) entry.accepted = false;
            entry.work = work;
        },

        /**
         * Pregunta por lo que se perdería en esas postulaciones y en esa parte de la página. true si se puede seguir.
         * `except` es lo que se está guardando.
         */
        async confirmLoss(
            { place, applicationIds }: { place: UnsavedPlace; applicationIds?: readonly string[] },
            { except, questions }: { except?: string; questions?: Partial<Record<UnsavedKind, LossQuestion>> } = {}
        ): Promise<boolean> {
            const atRisk = [...entries]
                .filter(([key, { work }]) => key !== except && work.place === place && (!applicationIds || applicationIds.includes(work.applicationId ?? "")))
                .map(([, entry]) => entry);
            const asked = new Set(
                KINDS.filter((kind) => atRisk.some(({ work }) => work.kind === kind)).map((kind) => questions?.[kind] ?? LOSS_QUESTIONS[kind])
            );
            for (const question of asked) {
                if (!(await ask({ ...question, destructive: true }))) return false;
            }
            for (const entry of atRisk) entry.accepted = true;
            return true;
        },

        /** El usuario lo canceló: se puede ir sin aviso. */
        discard(key: string) {
            const entry = entries.get(key);
            if (entry) entry.accepted = true;
        },

        /** Empieza a guardarse. Lo que devuelve se llama al terminar, con si se guardó. */
        saving(key: string): (saved: boolean) => void {
            const entry = entries.get(key);
            if (!entry) return () => {};
            entry.saving = true;
            return (saved) => {
                entry.saving = false;
                if (saved) entry.accepted = true;
                else if (entry.left) report(entry.work);
            };
        },

        /** Se fue de la pantalla. */
        leave(key: string) {
            const entry = entries.get(key);
            if (!entry) return;
            entries.delete(key);
            entry.left = true;
            if (!entry.saving && !entry.accepted) report(entry.work);
        },

        /** Llegó la lista nueva: lo que aceptó perder con el cambio anterior y sigue ahí vuelve a contar. */
        settle() {
            for (const entry of entries.values()) entry.accepted = false;
        },

        /** Con la página cerrada no se avisa nada: el usuario se fue a otra. */
        setOpen(open: boolean) {
            isOpen = open;
        },
    };
}

export type UnsavedRegistry = ReturnType<typeof createUnsavedRegistry>;
