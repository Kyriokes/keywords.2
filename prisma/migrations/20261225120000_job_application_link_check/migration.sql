-- Cuándo se revisó por última vez si la oferta sigue publicada y desde cuándo falta. Una oferta se da por cerrada
-- recién cuando falta en dos revisiones separadas: sin la segunda fecha no habría con qué comparar.
-- Las dos guardan la hora UTC. Solo agrega columnas vacías; IF NOT EXISTS: correr el archivo dos veces no falla ni cambia nada.

-- AlterTable
ALTER TABLE "JobApplication" ADD COLUMN IF NOT EXISTS "linkCheckedAt" TIMESTAMP(3);
ALTER TABLE "JobApplication" ADD COLUMN IF NOT EXISTS "linkMissedAt" TIMESTAMP(3);
