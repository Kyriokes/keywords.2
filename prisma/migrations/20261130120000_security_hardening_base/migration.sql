-- Base para los arreglos de seguridad: vencimiento de los tokens de agente, quién creó cada keyword
-- (para poner un tope por usuario y día) y el contador compartido de límites de pedidos.
-- Solo agrega columnas opcionales o con default y una tabla nueva; no toca datos existentes.
-- Las keywords que ya estaban quedan sin creador y con la fecha de esta migración como createdAt.

-- AlterTable
ALTER TABLE "AgentToken" ADD COLUMN "expiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Keyword" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "createdByProfileId" TEXT;

-- CreateTable
CREATE TABLE "RateLimitBucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "RateLimitBucket_resetAt_idx" ON "RateLimitBucket"("resetAt");

-- CreateIndex
CREATE INDEX "Keyword_createdByProfileId_createdAt_idx" ON "Keyword"("createdByProfileId", "createdAt");

-- AddForeignKey
ALTER TABLE "Keyword" ADD CONSTRAINT "Keyword_createdByProfileId_fkey" FOREIGN KEY ("createdByProfileId") REFERENCES "Profile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
