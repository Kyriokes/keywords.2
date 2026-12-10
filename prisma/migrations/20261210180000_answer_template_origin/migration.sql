-- Quién guardó cada plantilla de respuesta: el usuario en la app (USER) o el agente por MCP (AGENT).
-- Sirve para que el agente no pueda pisar una respuesta que cargó el usuario (por ejemplo, el sueldo).
-- Las plantillas que ya estaban quedan como USER: es el valor que las protege.

-- AlterTable
-- IF NOT EXISTS: si la base ya recibió la columna con `prisma db push`, la migración no falla.
ALTER TABLE "AnswerTemplate" ADD COLUMN IF NOT EXISTS "origin" TEXT NOT NULL DEFAULT 'USER';
