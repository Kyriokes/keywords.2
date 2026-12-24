-- Historial de cada postulación: por qué estados pasó y cuándo. Sin él, una entrevista que terminó en
-- rechazo dejaba de contar, y lo que no se registra al cambiar el estado no se puede recuperar después.
-- IF NOT EXISTS y los filtros del final: correr el archivo dos veces no falla ni duplica filas.

-- CreateTable
CREATE TABLE IF NOT EXISTS "ApplicationEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT,
    "note" TEXT,
    "actor" TEXT NOT NULL,
    "approximate" BOOLEAN NOT NULL DEFAULT false,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applicationId" TEXT NOT NULL,

    CONSTRAINT "ApplicationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ApplicationEvent_applicationId_occurredAt_idx" ON "ApplicationEvent"("applicationId", "occurredAt");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ApplicationEvent_applicationId_fkey') THEN
        ALTER TABLE "ApplicationEvent" ADD CONSTRAINT "ApplicationEvent_applicationId_fkey"
            FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- Historial de lo que ya estaba. El envío sale de appliedAt, que es la fecha en que se envió. Ningún evento queda
-- en el futuro (la fecha de hoy se guarda a las 12:00 UTC): quedaría después de lo que se anote desde ahora.
-- Las columnas guardan la hora UTC, así que "ahora" también se toma en UTC.
INSERT INTO "ApplicationEvent" ("id", "type", "status", "actor", "approximate", "occurredAt", "applicationId")
SELECT 'bf_applied_' || j."id", 'STATUS', 'APPLIED', 'SYSTEM', false,
    LEAST(j."appliedAt", CURRENT_TIMESTAMP AT TIME ZONE 'UTC'), j."id"
FROM "JobApplication" j
WHERE j."appliedAt" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "ApplicationEvent" e WHERE e."applicationId" = j."id" AND e."type" = 'STATUS' AND e."status" = 'APPLIED');

-- De la entrevista o el rechazo solo se sabe el estado actual: la fecha es la del último cambio de la fila,
-- aproximada, y siempre posterior al envío. Sin appliedAt el CASE da nulo y GREATEST lo ignora.
INSERT INTO "ApplicationEvent" ("id", "type", "status", "actor", "approximate", "occurredAt", "applicationId")
SELECT 'bf_status_' || j."status" || '_' || j."id", 'STATUS', j."status", 'SYSTEM', true,
    GREATEST(
        LEAST(j."updatedAt", CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
        CASE WHEN j."appliedAt" IS NOT NULL
            THEN LEAST(j."appliedAt", CURRENT_TIMESTAMP AT TIME ZONE 'UTC') + INTERVAL '1 millisecond'
        END
    ),
    j."id"
FROM "JobApplication" j
WHERE j."status" IN ('INTERVIEW', 'REJECTED')
  AND NOT EXISTS (SELECT 1 FROM "ApplicationEvent" e WHERE e."applicationId" = j."id" AND e."type" = 'STATUS' AND e."status" = j."status");
