-- SPEC-63: funciones de las ventanillas y la ventanilla a la que va cada persona.
-- Solo agrega: no cambia ni borra datos.
--
-- Orden (fuera de dev; en dev, `synchronize` lo crea al arrancar):
--   1. `spec62-pisos-y-salas.sql`, si la base es anterior a la SPEC-62.
--   2. Correr este archivo:  psql -v ON_ERROR_STOP=1 -U <usuario> -d <base> -f ...
--   3. Arrancar la API con el código de la SPEC-63.
--
-- Se puede correr varias veces.
BEGIN;

CREATE TABLE IF NOT EXISTS desk_functions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "businessId" uuid NOT NULL,
  name text NOT NULL,
  "nameKey" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS desk_functions_business_name_unique
  ON desk_functions ("businessId", "nameKey");

CREATE TABLE IF NOT EXISTS office_functions (
  "officeId" uuid NOT NULL,
  "functionId" uuid NOT NULL,
  CONSTRAINT office_functions_pk PRIMARY KEY ("officeId", "functionId"),
  CONSTRAINT office_functions_office_fk FOREIGN KEY ("officeId")
    REFERENCES offices (id) ON DELETE CASCADE,
  CONSTRAINT office_functions_function_fk FOREIGN KEY ("functionId")
    REFERENCES desk_functions (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS office_functions_function_idx
  ON office_functions ("functionId");

ALTER TABLE tickets ADD COLUMN IF NOT EXISTS "deskId" uuid;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tickets_desk_fk'
  ) THEN
    ALTER TABLE tickets ADD CONSTRAINT tickets_desk_fk
      FOREIGN KEY ("deskId") REFERENCES offices (id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS tickets_desk_idx ON tickets ("deskId");

COMMIT;
