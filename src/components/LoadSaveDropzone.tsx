import { motion } from 'framer-motion';
import { PackageOpen, Download } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { getApplicationDescriptions } from '@/actions/application-actions';
import { fetchDescriptionsInBatches } from '@/lib/applications/descriptions';
import { describeRestore, restoreBackup } from '@/lib/restoreBackup';
import { useApplicationStore } from '@/store/applicationStore';
import { useCvStore } from '@/store/cvStore';
import { Button } from '@/components/ui/button';

interface LoadSaveDropzoneProps {
  onFileSelected?: (file: File) => void;
}

export function LoadSaveDropzone({ onFileSelected }: LoadSaveDropzoneProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const handleLoadSave = () => {
    fileInputRef.current?.click();
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const processFile = async (file: File) => {
    // 5MB limit check (5 * 1024 * 1024 bytes)
    const MAX_FILE_SIZE = 5 * 1024 * 1024; 
    
    if (file.size > MAX_FILE_SIZE) {
      toast.error(`El archivo es demasiado grande. El límite es de 5MB.`);
      return;
    }

    try {
      setIsLoading(true);
      // La librería de Excel pesa cientos de KB: se descarga recién cuando se usa
      const { importFromExcel } = await import('@/lib/excel');
      const data = await importFromExcel(file);

      const summary = await restoreBackup(data, {
          existingCvTexts: useCvStore.getState().cvs.map((cv) => cv.text),
          addCv: (cv) => useCvStore.getState().addCv(cv),
          addApplication: (app) => useApplicationStore.getState().addApplication(app)
      });

      if (summary.cvError) toast.error(summary.cvError);
      toast.success(describeRestore(summary));
      onFileSelected?.(file);
    } catch (error) {
      console.error(error);
      toast.error("Error al procesar el archivo Excel.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    const file = e.dataTransfer.files?.[0];
    if (file) {
      if (file.name.endsWith('.xlsx') || file.name.endsWith('.xls')) {
        processFile(file);
      } else {
        toast.error("Formato de archivo no soportado. Usá .xlsx o .xls");
      }
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      processFile(file);
    }
    // Reset input value to allow selecting the same file again
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDownload = async (e: React.MouseEvent) => {
    e.stopPropagation(); // Prevent triggering the dropzone click
    try {
      const { applications } = useApplicationStore.getState();
      const { cvs } = useCvStore.getState();

      if (applications.length === 0 && cvs.length === 0) {
        toast.warning("No hay datos para exportar.");
        return;
      }

      setIsLoading(true);
      // La lista del panel no trae las descripciones: se piden solo para el archivo, de a lotes
      const withoutDescription = applications.filter((app) => app.jobDescription === undefined).map((app) => app.id);
      const [{ exportToExcel }, descriptions] = await Promise.all([
        import('@/lib/excel'),
        fetchDescriptionsInBatches(withoutDescription, getApplicationDescriptions)
      ]);
      // Van todos los CV, no solo el activo
      exportToExcel(
        applications.map((app) => ({ ...app, jobDescription: app.jobDescription ?? descriptions[app.id] ?? '' })),
        cvs
      );
      toast.success("Archivo Excel generado correctamente.");
    } catch (error) {
      console.error(error);
      toast.error("Error al generar el archivo Excel.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="h-full flex flex-col gap-4">
      <motion.div
        whileHover={{ scale: 1.02 }}
        whileTap={{ scale: 0.98 }}
        onClick={handleLoadSave}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "relative flex flex-col items-center justify-center p-8 rounded-2xl border-2 border-dashed transition-all duration-300 text-center flex-1 cursor-pointer",
          isDragging 
            ? "border-primary bg-primary/10 scale-105" 
            : "border-muted-foreground/30 bg-card hover:border-primary/50 hover:shadow-xl",
          isLoading && "opacity-50 pointer-events-none"
        )}
      >
        <div className={cn(
          "p-4 rounded-full shadow-sm mb-4 transition-colors",
          isDragging ? "bg-primary/20" : "bg-background"
        )}>
          <PackageOpen className={cn(
            "w-10 h-10",
            isDragging ? "text-primary" : "text-blue-500"
          )} />
        </div>
        
        <h3 className="text-xl font-semibold mb-2">Cargar Save File</h3>
        <p className="text-sm text-muted-foreground">
          {isDragging ? "Soltá el archivo acá" : "Arrastrá tu archivo .xlsx acá"}
        </p>
      </motion.div>
      
      <Button 
        variant="outline" 
        className="w-full gap-2 border-dashed"
        onClick={handleDownload}
      >
        <Download className="w-4 h-4" />
        Descargar Save File Actual
      </Button>

      <p className="text-xs text-muted-foreground">
        El archivo guarda tus postulaciones (fecha, estado, empresa, links, descripción, keywords, match y notas) y
        todos tus CV. Al cargarlo vuelven las postulaciones con su fecha, estado, empresa, links, descripción y
        keywords, y los CV con su nombre y su texto. El match se calcula de nuevo con tu CV activo. No se restauran
        las notas, el motivo de descarte, las respuestas y cartas enviadas ni el archivo y el idioma de cada CV. Una
        oferta de la cola vuelve a la cola solo si su formulario lo completa el agente; si no, vuelve como guardada.
        Las aprobadas vuelven pendientes de aprobación: el agente no las envía hasta que las apruebes de nuevo.
        Tampoco guarda las entrevistas y los contactos que cargaste, ni el historial de cada postulación: al cargarlo
        arranca de nuevo desde el estado que tenía, así que una rechazada después de una entrevista deja de contar como
        entrevista.
      </p>

      <input 
        type="file" 
        ref={fileInputRef} 
        className="hidden" 
        accept=".xlsx,.xls"
        onChange={handleFileChange}
      />
    </div>
  );
}
