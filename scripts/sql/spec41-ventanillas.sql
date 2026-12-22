-- SPEC-41: televisor con o sin admisiones, consultorios de la admisionista,
-- envío al consultorio, y "puestos" -> "ventanillas".
--
-- En dev, las columnas las crea `synchronize` al arrancar; este archivo se
-- corre igual por la parte 2 (los nombres). Se puede correr varias veces.
--
--   docker exec -i DigiTurnoDB psql -U postgres -d digiturno < scripts/sql/spec41-ventanillas.sql

-- 0. El valor nuevo del enum, fuera de la transacción.
ALTER TYPE screens_show_enum ADD VALUE IF NOT EXISTS 'none';

BEGIN;

-- 1. Estructura.
ALTER TABLE screens
  ADD COLUMN IF NOT EXISTS "showAdmissions" boolean NOT NULL DEFAULT true;

ALTER TABLE tickets ADD COLUMN IF NOT EXISTS "referredFromId" uuid;
DO $$
BEGIN
  -- `synchronize` le pone otro nombre: se busca por la columna.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'tickets'::regclass AND c.contype = 'f'
      AND a.attname = 'referredFromId'
  ) THEN
    ALTER TABLE tickets ADD CONSTRAINT tickets_referred_from_fk
      FOREIGN KEY ("referredFromId") REFERENCES tickets (id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS tickets_referred_from_unique
  ON tickets ("referredFromId")
  WHERE "referredFromId" IS NOT NULL AND "status" <> 'CANCELLED';

CREATE TABLE IF NOT EXISTS user_referral_offices (
  "userId" uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  "officeId" uuid NOT NULL REFERENCES offices (id) ON DELETE CASCADE,
  PRIMARY KEY ("userId", "officeId")
);
CREATE INDEX IF NOT EXISTS user_referral_offices_office
  ON user_referral_offices ("officeId");

-- 2. "Puesto N" -> "Ventanilla N", solo en las de admisión y solo si el nombre
--    nuevo está libre en el negocio.
UPDATE offices o
SET name = regexp_replace(o.name, '^\s*puesto\M', 'Ventanilla', 'i'),
    "nameKey" = regexp_replace(o."nameKey", '^puesto\M', 'ventanilla')
FROM services s
WHERE s.id = o."serviceId"
  AND s."isAdmissions"
  AND o."roomId" IS NOT NULL
  AND o."nameKey" ~ '^puesto\M'
  AND NOT EXISTS (
    SELECT 1 FROM offices x
    WHERE x."businessId" = o."businessId"
      AND x."nameKey" = regexp_replace(o."nameKey", '^puesto\M', 'ventanilla')
  );

-- La frase de la voz, solo si sigue siendo la de fábrica.
UPDATE business_settings b
SET voice = jsonb_set(
      b.voice,
      ARRAY['officePhraseByService', s.id::text],
      '"admisiones, ventanilla {number}"'
    ),
    version = b.version + 1
FROM services s
WHERE s."businessId" = b."businessId"
  AND s."isAdmissions"
  AND b.voice -> 'officePhraseByService' ->> s.id::text = 'admisiones, puesto {number}';

COMMIT;
