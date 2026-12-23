-- SPEC-49: formatos de carga por negocio y citas sin documento.
-- No cambia ningún dato.
--
-- En dev lo crea `synchronize` al arrancar. Fuera de dev, correr este archivo
-- ANTES de desplegar. Se puede correr varias veces.

ALTER TABLE appointments ALTER COLUMN "patientDocument" DROP NOT NULL;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS "patientFirstName" text;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS "patientKey" text;
CREATE UNIQUE INDEX IF NOT EXISTS appointment_without_document
  ON appointments ("businessId", "date", "professionalId", "startsAt", "patientKey")
  WHERE "patientDocument" IS NULL;

ALTER TABLE appointment_imports ADD COLUMN IF NOT EXISTS "formatName" text;

DO $$ BEGIN
  CREATE TYPE "appointment_import_formats_dateorder_enum" AS ENUM ('DMY', 'MDY', 'YMD');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "appointment_import_formats_nameorder_enum" AS ENUM ('FIRST_NAME_FIRST', 'LAST_NAME_FIRST');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS appointment_import_formats (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "businessId" uuid NOT NULL REFERENCES businesses (id) ON DELETE CASCADE,
  name text NOT NULL,
  "nameKey" text NOT NULL,
  columns jsonb NOT NULL,
  "dateOrder" "appointment_import_formats_dateorder_enum" NOT NULL,
  "nameOrder" "appointment_import_formats_nameorder_enum" NOT NULL,
  "createdBy" uuid,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS appointment_import_formats_name_unique
  ON appointment_import_formats ("businessId", "nameKey");
