import { create } from 'zustand';
import { getOfferCoverage } from '@/actions/job-search-actions';
import type { Coverage } from '@/lib/ingest/coverage';
import { createApplication, getApplications, deleteApplication, clearApplications, updateApplicationStatus as updateApplicationStatusAction } from '@/actions/application-actions';

import type { ActionResult, ApplicationStatusValue } from '@/lib/validation';

export type ApplicationStatus = ApplicationStatusValue;

export interface JobApplication {
  id: string;
  date: string;
  link?: string;
  jobTitle: string;
  /** La lista del panel no la trae (pesa mucho): se pide al abrir el detalle o al exportar. */
  jobDescription?: string;
  detectedWords: string[];
  positionId?: string;
  /** Rol estandarizado del diccionario (ej: "Frontend Developer"); ausente si no se pudo clasificar. */
  role?: string;
  seniority?: string;
  provider?: string;
  status: string;
  company?: string;
  /** Formulario de postulación externo, si es distinto de `link`. */
  applyUrl?: string;
  applyMode?: string;
  /** Portal de donde salió la oferta (himalayas, greenhouse, manual...). */
  source?: string;
  /** Match con el CV calculado al ingresar, de 0 a 100. */
  score?: number;
  /** Resumen del ingreso (modalidad, años, match) y lo que anotó Claude al postular. */
  notes?: string;
  /** Por qué se descartó y qué lo motivó; valores en src/lib/applications/skipReasons.ts. */
  skipReason?: string;
  skipDetail?: string;
}

export interface PendingApplication {
  data: Omit<JobApplication, 'id' | 'date' | 'status'>;
  /** Palabras de `data.detectedWords` que todavía no están en el diccionario. */
  unverifiedWords?: string[];
  providerUsed: string;
  excludedProviders: string[];
  /** Estado con el que se guarda: ya enviada, para que la complete Claude o para después. */
  status?: string;
}

interface ApplicationState {
  applications: JobApplication[];
  pendingApplication: PendingApplication | null;
  isLoading: boolean;
  /** La última carga falló: una lista vacía no significa que no haya postulaciones. */
  loadFailed: boolean;
  /** Por qué la búsqueda no había traído la última oferta cargada a mano. */
  coverage: { title: string; result: Coverage } | null;

  // Actions
  /** Se llama con la oferta ya guardada; si falla no pasa nada. */
  checkCoverage: (offer: { jobTitle: string; link?: string; applyUrl?: string }) => Promise<void>;
  clearCoverage: () => void;
  fetchApplications: () => Promise<void>;
  addApplication: (appData: Omit<JobApplication, 'id' | 'date' | 'detectedWords' | 'status'> & { detectedWords?: string[], provider?: string, reviewed?: boolean, date?: string, status?: string }) => Promise<void>;
  removeApplication: (id: string) => Promise<void>;
  clearAllApplications: () => Promise<void>;
  /** Un cambio que el servidor no permite vuelve como `ok: false` con el mensaje para mostrar. */
  updateApplicationStatus: (id: string, status: ApplicationStatus) => Promise<ActionResult>;
  setPendingApplication: (app: PendingApplication | null) => void;
}

// Una respuesta que llega después de otro pedido (o de cerrar el aviso) no se muestra
let coverageRequest = 0;

export const useApplicationStore = create<ApplicationState>((set, get) => ({
  applications: [],
  pendingApplication: null,
  isLoading: false,
  loadFailed: false,
  coverage: null,

  checkCoverage: async ({ jobTitle, link, applyUrl }) => {
    const request = ++coverageRequest;
    set({ coverage: null });
    try {
      const result = await getOfferCoverage(link, applyUrl);
      if (result && request === coverageRequest) set({ coverage: { title: jobTitle, result } });
    } catch (error) {
      console.error('Failed to check coverage:', error);
    }
  },

  clearCoverage: () => {
    coverageRequest++;
    set({ coverage: null });
  },

  fetchApplications: async () => {
    set({ isLoading: true });
    try {
      const apps = await getApplications();
      set({ applications: apps, loadFailed: false });
    } catch (error) {
      console.error('Failed to fetch applications:', error);
      set({ loadFailed: true });
    } finally {
      set({ isLoading: false });
    }
  },

  addApplication: async (appData) => {
    set({ isLoading: true });
    try {
      // 1. Check local duplicates before server call to fail fast
      if (appData.link) {
          const exists = get().applications.some(
              (a) => a.link?.trim().toLowerCase() === appData.link?.trim().toLowerCase()
          );
          if (exists) throw new Error("Esta oferta ya existe (link duplicado).");
      }

      // 2. Call Server Action
      const result = await createApplication({
          jobTitle: appData.jobTitle,
          jobDescription: appData.jobDescription ?? "",
          link: appData.link,
          detectedWords: appData.detectedWords || [],
          positionTitle: appData.positionId,
          provider: appData.provider,
          reviewed: appData.reviewed,
          date: appData.date,
          status: appData.status,
          company: appData.company,
          applyUrl: appData.applyUrl
      });

      // Los errores esperados llegan como valor: se relanzan acá con un mensaje para el usuario
      if (!result.ok) throw new Error(result.message);

      // 3. Update Local State
      set((state) => ({
        applications: [result.data, ...state.applications]
      }));
    } catch (error) {
      console.error('Failed to add application:', error);
      throw error;
    } finally {
      set({ isLoading: false });
    }
  },

  removeApplication: async (id) => {
    set({ isLoading: true });
    try {
      await deleteApplication(id);
      set((state) => ({
        applications: state.applications.filter((app) => app.id !== id),
      }));
    } catch (error) {
      console.error('Failed to delete application:', error);
      throw error;
    } finally {
      set({ isLoading: false });
    }
  },

  clearAllApplications: async () => {
    set({ isLoading: true });
    try {
      await clearApplications();
      set({ applications: [] });
    } catch (error) {
      console.error('Failed to clear applications:', error);
      throw error;
    } finally {
      set({ isLoading: false });
    }
  },

  updateApplicationStatus: async (id, status) => {
    const previousStatus = get().applications.find((app) => app.id === id)?.status;
    if (!previousStatus || previousStatus === status) return { ok: true, data: undefined };

    const setStatus = (next: string, changes: Partial<JobApplication> = {}) =>
      set((state) => ({
        applications: state.applications.map((app) =>
          app.id === id ? { ...app, ...changes, status: next } : app
        ),
      }));

    setStatus(status);

    try {
      const result = await updateApplicationStatusAction(id, status);
      if (!result.ok) {
        setStatus(previousStatus);
        return result;
      }
      // Al salir de descartada el servidor borra el motivo: acá también, para que el detalle no lo siga mostrando
      setStatus(result.data.status, previousStatus === 'SKIPPED' ? { skipReason: undefined, skipDetail: undefined } : {});
      return { ok: true, data: undefined };
    } catch (error) {
      setStatus(previousStatus);
      throw error;
    }
  },

  setPendingApplication: (pendingApplication) => set({ pendingApplication }),
}));
