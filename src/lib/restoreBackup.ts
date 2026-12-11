import type { ImportedBackup } from "@/lib/excel";

// Carga en el perfil lo que trae un respaldo. Sin la librería de Excel ni los stores: recibe por dónde
// guardar, así se puede probar y el panel no baja la librería hasta que hace falta.

/** Lo que se manda de cada postulación: lo que el usuario escribe o elige. El resto lo decide el servidor. */
export interface RestoredApplication {
    jobTitle: string;
    jobDescription: string;
    link?: string;
    detectedWords: string[];
    positionId?: string;
    date: string;
    status: string;
    company?: string;
    applyUrl?: string;
}

export interface RestoreTarget {
    /** Texto de los CV que el perfil ya tiene, para no cargarlos dos veces. */
    existingCvTexts: string[];
    addCv(cv: { name: string; text: string; keywords: string[] }): Promise<void>;
    addApplication(application: RestoredApplication): Promise<void>;
}

export interface RestoreSummary {
    applications: number;
    /** Postulaciones que no entraron: ya estaban (mismo link) o no eran válidas. */
    skippedApplications: number;
    /** Ofertas que estaban en la cola y entraron como guardadas. */
    movedToSaved: number;
    /** Ofertas aprobadas que volvieron a la cola pendientes de aprobación. */
    backToApproval: number;
    cvs: number;
    /** CV que ya estaban en el perfil o repetidos en el archivo. */
    repeatedCvs: number;
    failedCvs: number;
    /** Por qué no entró el primer CV que falló. */
    cvError?: string;
}

// Excel guarda los saltos de línea de Windows como saltos simples: para comparar, valen lo mismo
const sameLineEnds = (text: string) => text.replace(/\r\n/g, "\n");

export async function restoreBackup(backup: ImportedBackup, target: RestoreTarget, today: Date = new Date()): Promise<RestoreSummary> {
    const summary: RestoreSummary = {
        applications: 0,
        skippedApplications: 0,
        movedToSaved: 0,
        backToApproval: 0,
        cvs: 0,
        repeatedCvs: 0,
        failedCvs: 0,
    };

    // Los CV van primero y el activo antes que los demás: en un perfil vacío el primero queda como activo,
    // y el match de cada postulación se calcula con el CV activo en el momento en que entra
    const knownTexts = new Set(target.existingCvTexts.map(sameLineEnds));
    for (const cv of backup.cvs) {
        if (cv.text.trim() && knownTexts.has(sameLineEnds(cv.text))) {
            summary.repeatedCvs++;
            continue;
        }
        try {
            await target.addCv({
                name: cv.name || `Importado (${today.toLocaleDateString()})`,
                text: cv.text,
                keywords: cv.keywords,
            });
            summary.cvs++;
            knownTexts.add(sameLineEnds(cv.text));
        } catch (error) {
            summary.failedCvs++;
            summary.cvError ??= error instanceof Error ? error.message : "No se pudo importar el CV del archivo.";
        }
    }

    for (const app of backup.applications) {
        try {
            await target.addApplication({
                jobTitle: app.jobTitle || "Imported Job",
                jobDescription: app.jobDescription || "",
                link: app.link,
                detectedWords: app.detectedWords || [],
                positionId: app.positionId,
                // Sin esto el respaldo volvía con la fecha de hoy y todo como "Enviada"
                date: app.date,
                status: app.status,
                company: app.company,
                applyUrl: app.applyUrl,
            });
            summary.applications++;
            if (app.leftQueue) summary.movedToSaved++;
            if (app.needsApproval) summary.backToApproval++;
        } catch (error) {
            console.error("Failed to import app", error);
            summary.skippedApplications++;
        }
    }

    return summary;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Resumen para mostrar al terminar: lo que entró y todo lo que no volvió igual que como estaba. */
export function describeRestore(summary: RestoreSummary): string {
    const parts = [`Datos cargados: ${count(summary.applications, "postulación", "postulaciones")} y ${summary.cvs} CV.`];
    if (summary.skippedApplications > 0) {
        parts.push(
            summary.skippedApplications === 1
                ? "Se omitió 1 postulación (duplicada o inválida)."
                : `Se omitieron ${summary.skippedApplications} postulaciones (duplicadas o inválidas).`
        );
    }
    if (summary.movedToSaved > 0) {
        parts.push(
            summary.movedToSaved === 1
                ? "1 oferta que estaba en la cola volvió como guardada: el archivo no trae lo necesario para que la complete el agente."
                : `${summary.movedToSaved} ofertas que estaban en la cola volvieron como guardadas: el archivo no trae lo necesario para que las complete el agente.`
        );
    }
    if (summary.backToApproval > 0) {
        parts.push(
            summary.backToApproval === 1
                ? "1 oferta aprobada volvió a la cola pendiente de aprobación: el agente no la toma hasta que la apruebes de nuevo."
                : `${summary.backToApproval} ofertas aprobadas volvieron a la cola pendientes de aprobación: el agente no las toma hasta que las apruebes de nuevo.`
        );
    }
    if (summary.repeatedCvs > 0) {
        parts.push(summary.repeatedCvs === 1 ? "1 CV ya estaba cargado." : `${summary.repeatedCvs} CV ya estaban cargados.`);
    }
    if (summary.failedCvs > 0) {
        parts.push(summary.failedCvs === 1 ? "1 CV no se pudo cargar." : `${summary.failedCvs} CV no se pudieron cargar.`);
    }
    return parts.join(" ");
}
