-- SPEC-44: la admisionista que atiende cada ventanilla. No cambia ningún dato.
--
-- En dev la columna la crea `synchronize` al arrancar. Fuera de dev, correr
-- este archivo ANTES de desplegar. Se puede correr varias veces.

ALTER TABLE offices ADD COLUMN IF NOT EXISTS "assignedUserId" uuid;

CREATE UNIQUE INDEX IF NOT EXISTS offices_assigned_user_unique
  ON offices ("assignedUserId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'offices_assigned_user_fk'
  ) THEN
    ALTER TABLE offices
      ADD CONSTRAINT offices_assigned_user_fk
      FOREIGN KEY ("assignedUserId") REFERENCES users (id) ON DELETE SET NULL;
  END IF;
END $$;
