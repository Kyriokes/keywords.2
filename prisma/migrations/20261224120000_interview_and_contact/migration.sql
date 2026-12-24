-- Entrevistas y contactos de cada postulación, que carga el usuario. Con la fecha real de la entrevista, "Para seguir"
-- propone agradecer cuando ya fue y no cuando se anotó; el mail de un contacto deja abrir el mensaje ya dirigido.
-- Solo agrega dos tablas vacías: no toca ninguna fila de las que ya están.
-- IF NOT EXISTS y las consultas a pg_constraint: correr el archivo dos veces no falla ni cambia nada.

-- CreateTable
CREATE TABLE IF NOT EXISTS "Interview" (
    "id" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "timeZone" TEXT NOT NULL,
    "durationMinutes" INTEGER,
    "platform" TEXT,
    "meetingUrl" TEXT,
    "notes" TEXT,
    "outcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "applicationId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,

    CONSTRAINT "Interview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Contact" (
    "id" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "role" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "applicationId" TEXT,
    "profileId" TEXT NOT NULL,

    CONSTRAINT "Contact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Interview_applicationId_startsAt_idx" ON "Interview"("applicationId", "startsAt");
CREATE INDEX IF NOT EXISTS "Interview_profileId_idx" ON "Interview"("profileId");
CREATE INDEX IF NOT EXISTS "Contact_profileId_idx" ON "Contact"("profileId");
CREATE INDEX IF NOT EXISTS "Contact_applicationId_idx" ON "Contact"("applicationId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Interview_applicationId_fkey') THEN
        ALTER TABLE "Interview" ADD CONSTRAINT "Interview_applicationId_fkey"
            FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Interview_profileId_fkey') THEN
        ALTER TABLE "Interview" ADD CONSTRAINT "Interview_profileId_fkey"
            FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Contact_applicationId_fkey') THEN
        ALTER TABLE "Contact" ADD CONSTRAINT "Contact_applicationId_fkey"
            FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Contact_profileId_fkey') THEN
        ALTER TABLE "Contact" ADD CONSTRAINT "Contact_profileId_fkey"
            FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
