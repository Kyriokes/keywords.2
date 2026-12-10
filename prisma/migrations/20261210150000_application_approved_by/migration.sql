-- Quién aprobó cada postulación: el usuario en la cola (USER), el agente por MCP (AGENT) o la aprobación
-- automática de la búsqueda (AUTO). Sirve para distinguir un consentimiento dado en la web de uno que
-- solo declara el agente. Columna opcional: las filas que ya estaban quedan en NULL (origen desconocido).

-- AlterTable
-- IF NOT EXISTS: si la base ya recibió la columna con `prisma db push`, la migración no falla.
ALTER TABLE "JobApplication" ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;
