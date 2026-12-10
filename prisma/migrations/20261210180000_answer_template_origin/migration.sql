-- Quién guardó cada plantilla de respuesta: el usuario en la app (USER) o el agente por MCP (AGENT).
-- Sirve para que el agente no pueda pisar una respuesta que cargó el usuario (por ejemplo, el sueldo).
-- Las plantillas que ya estaban quedan como USER: es el valor que las protege.

-- AlterTable
ALTER TABLE "AnswerTemplate" ADD COLUMN "origin" TEXT NOT NULL DEFAULT 'USER';
