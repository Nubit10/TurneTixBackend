-- SPEC-65: varias sedes por administrador, televisores incluidos en el plan y sin
-- puesta en marcha.
--
-- En TODA base, tambien en dev, ANTES de arrancar la API con este codigo:
-- `synchronize` borraria las columnas viejas sin copiar nada.
--   1. Parar la API.   2. pg_dump.   3. Este script.   4. Arrancar.
--   psql -v ON_ERROR_STOP=1 -U <usuario> -d <base> -f ...
--
-- Lo unico que se pierde son los precios de puesta en marcha de los planes.
-- Se puede correr varias veces.

-- El dueño de la institucion es un rol propio: no administra ninguna sede.
ALTER TYPE users_role_enum ADD VALUE IF NOT EXISTS 'OWNER' BEFORE 'ADMIN';

BEGIN;

-- 1. Los televisores que el plan incluye en la sede principal (antes, su maximo).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema()
                AND table_name = 'plans' AND column_name = 'maxScreens') THEN
    ALTER TABLE plans RENAME COLUMN "maxScreens" TO "includedScreens";
  END IF;
END $$;

-- La sede adicional es un paquete propio: su valor ya trae 2 televisores. El
-- precio se cambia solo la primera vez: despues manda el del panel.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = current_schema()
                    AND table_name = 'plans'
                    AND column_name = 'siteIncludedScreens') THEN
    ALTER TABLE plans
      ADD COLUMN "siteIncludedScreens" integer NOT NULL DEFAULT 2;
    UPDATE plans SET "extraSitePrice" = 250000
     WHERE name = 'Esencial' AND "extraSitePrice" = 200000;
  END IF;
END $$;

-- 2. De los contratados quedan los adicionales: lo que pasa de los incluidos.
ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS "extraScreens" integer NOT NULL DEFAULT 0;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema()
                AND table_name = 'businesses'
                AND column_name = 'contractedScreens') THEN
    UPDATE businesses b
       SET "extraScreens" = GREATEST(0, b."contractedScreens" -
             CASE WHEN o."mainSiteId" = b.id THEN p."includedScreens"
                  ELSE p."siteIncludedScreens" END)
      FROM organizations o JOIN plans p ON p.id = o."planId"
     WHERE o.id = b."organizationId";
    ALTER TABLE businesses DROP COLUMN "contractedScreens";
  END IF;
END $$;

-- 3. Los pagos de puesta en marcha pasan a «Otro»: mismo valor y misma fecha.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
              WHERE t.typname = 'payments_concept_enum' AND e.enumlabel = 'SETUP') THEN
    UPDATE payments
       SET concept = 'OTHER',
           note = CASE WHEN COALESCE(TRIM(note), '') = '' THEN 'Puesta en marcha'
                       ELSE 'Puesta en marcha. ' || note END
     WHERE concept = 'SETUP';
    ALTER TYPE payments_concept_enum RENAME TO payments_concept_enum_old;
    CREATE TYPE payments_concept_enum AS ENUM ('SUBSCRIPTION', 'OTHER');
    ALTER TABLE payments
      ALTER COLUMN concept DROP DEFAULT,
      ALTER COLUMN concept TYPE payments_concept_enum
        USING concept::text::payments_concept_enum,
      ALTER COLUMN concept SET DEFAULT 'SUBSCRIPTION';
    DROP TYPE payments_concept_enum_old;
  END IF;
END $$;

ALTER TABLE plans
  DROP COLUMN IF EXISTS "setupPrice",
  DROP COLUMN IF EXISTS "siteSetupPrice";

-- 4. La cantidad de televisores la dice el plan, no un texto que se contradiga.
UPDATE plans
   SET features = array_replace(
         array_remove(features, 'Hasta 4 televisores por sede'),
         'Un televisor incluido, con llamado por nombre y voz',
         'Llamado por nombre y voz');

-- 5. Las sedes que un administrador lleva ademas de la suya.
CREATE TABLE IF NOT EXISTS user_sites (
  "userId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "businessId" uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  PRIMARY KEY ("userId", "businessId")
);
CREATE INDEX IF NOT EXISTS user_sites_business_idx ON user_sites ("businessId");

COMMIT;

-- Lo que paga cada cliente al mes, con precios de lista.
SELECT o.name AS cliente, p.name AS plan,
       p."monthlyPrice" + (COUNT(b.id) - 1) * p."extraSitePrice"
         + SUM(b."extraScreens") * p."extraScreenPrice"
         AS mensualidad,
       o."agreedMonthlyPrice" AS acordado
  FROM organizations o
  JOIN plans p ON p.id = o."planId"
  JOIN businesses b ON b."organizationId" = o.id AND b."isActive"
 GROUP BY o.id, p.id ORDER BY o.name;
