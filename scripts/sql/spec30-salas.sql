-- SPEC-30: de los grupos de TV (SPEC-21) a las SALAS con sus televisores.
--
-- Solo para la base LOCAL que ya tenía grupos. Correr con la API APAGADA y
-- ANTES de arrancar el código nuevo; después `synchronize` (STAGE=dev) pone
-- las llaves e índices que faltan. Antes, copia de seguridad:
--   docker exec DigiTurnoDB pg_dump -U postgres -d digiturno -t screens \
--     -t 'screen_group*' -t screen_pins -t screen_pin_cessions > respaldo.sql
-- Correr:
--   docker exec -i DigiTurnoDB psql -U postgres -d digiturno -v ON_ERROR_STOP=1 < scripts/sql/spec30-salas.sql

BEGIN;

-- Los desvinculados ya no sirven: el televisor nuevo nace en el panel.
DELETE FROM screens WHERE "revokedAt" IS NOT NULL;

CREATE TABLE rooms (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "businessId" uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  "nameKey" text NOT NULL,
  floor text,
  position integer NOT NULL DEFAULT 0,
  "createdBy" uuid,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

-- Cada grupo pasa a ser una sala con el mismo id y nombre.
INSERT INTO rooms (id, "businessId", name, "nameKey", position, "createdBy", "createdAt", "updatedAt")
SELECT g.id, g."businessId", g.name, g."nameKey",
       row_number() OVER (PARTITION BY g."businessId" ORDER BY g.name) - 1,
       g."createdBy", g."createdAt", g."updatedAt"
FROM screen_groups g;

-- Los vinculados sin grupo van a la sala "General" de su negocio.
CREATE TEMP TABLE general_rooms AS
SELECT x."businessId", uuid_generate_v4() AS id,
       CASE WHEN EXISTS (SELECT 1 FROM rooms r WHERE r."businessId" = x."businessId" AND r."nameKey" = 'general')
            THEN 'Televisores sin sala' ELSE 'General' END AS name
FROM (SELECT DISTINCT "businessId" FROM screens WHERE "groupId" IS NULL) x;

INSERT INTO rooms (id, "businessId", name, "nameKey", position)
SELECT gr.id, gr."businessId", gr.name, lower(gr.name),
       (SELECT coalesce(max(r.position), -1) + 1 FROM rooms r WHERE r."businessId" = gr."businessId")
FROM general_rooms gr;

-- Los televisores: sala, nombre único en ella, orden, PIN (ninguno aún), qué muestran.
ALTER TABLE screens
  ADD COLUMN "roomId" uuid,
  ADD COLUMN "nameKey" text,
  ADD COLUMN position integer NOT NULL DEFAULT 0,
  ADD COLUMN "pinHash" text,
  ADD COLUMN "pinEncrypted" text,
  ADD COLUMN "linkedAt" timestamptz,
  ADD COLUMN "showAll" boolean NOT NULL DEFAULT true,
  ADD COLUMN presentation jsonb,
  ADD COLUMN layout jsonb,
  ADD COLUMN media jsonb,
  ADD COLUMN "createdBy" uuid,
  ADD COLUMN "updatedAt" timestamptz NOT NULL DEFAULT now();

UPDATE screens s SET "roomId" = s."groupId", "showAll" = false, presentation = g.presentation
FROM screen_groups g WHERE g.id = s."groupId";

UPDATE screens s SET "roomId" = gr.id
FROM general_rooms gr WHERE s."groupId" IS NULL AND gr."businessId" = s."businessId";

UPDATE screens SET "linkedAt" = "createdAt",
  "nameKey" = lower(regexp_replace(btrim(name), '\s+', ' ', 'g'));

-- Dos con el mismo nombre en la misma sala: al segundo se le suma un número.
WITH dup AS (
  SELECT id, row_number() OVER (PARTITION BY "roomId", "nameKey" ORDER BY "createdAt") AS n
  FROM screens
)
UPDATE screens s SET name = s.name || ' ' || dup.n,
  "nameKey" = s."nameKey" || ' ' || dup.n
FROM dup WHERE dup.id = s.id AND dup.n > 1;

WITH ord AS (
  SELECT id, row_number() OVER (PARTITION BY "roomId" ORDER BY "createdAt") - 1 AS p FROM screens
)
UPDATE screens s SET position = ord.p FROM ord WHERE ord.id = s.id;

ALTER TABLE screens
  ALTER COLUMN "roomId" SET NOT NULL,
  ALTER COLUMN "nameKey" SET NOT NULL,
  ALTER COLUMN "tokenHash" DROP NOT NULL;

-- Lo que mostraba el grupo pasa a cada televisor del grupo.
CREATE TABLE screen_coverage_services (
  "screenId" uuid NOT NULL,
  "serviceId" uuid NOT NULL,
  "all" boolean NOT NULL DEFAULT false,
  "generalConsultation" boolean NOT NULL DEFAULT false,
  PRIMARY KEY ("screenId", "serviceId")
);
CREATE TABLE screen_coverage_programs (
  "screenId" uuid NOT NULL,
  "programId" uuid NOT NULL,
  PRIMARY KEY ("screenId", "programId")
);
CREATE TABLE screen_coverage_specialties (
  "screenId" uuid NOT NULL,
  "specialtyId" uuid NOT NULL,
  PRIMARY KEY ("screenId", "specialtyId")
);

INSERT INTO screen_coverage_services ("screenId", "serviceId", "all", "generalConsultation")
SELECT s.id, x."serviceId", x."all", x."generalConsultation"
FROM screens s JOIN screen_group_services x ON x."groupId" = s."groupId";

INSERT INTO screen_coverage_programs ("screenId", "programId")
SELECT s.id, x."programId"
FROM screens s JOIN screen_group_programs x ON x."groupId" = s."groupId";

INSERT INTO screen_coverage_specialties ("screenId", "specialtyId")
SELECT s.id, x."specialtyId"
FROM screens s JOIN screen_group_specialties x ON x."groupId" = s."groupId";

-- Un televisor "de grupo" que se quedó sin nada que mostrar, muestra todo.
UPDATE screens s SET "showAll" = true
WHERE s."showAll" = false
  AND NOT EXISTS (SELECT 1 FROM screen_coverage_services c WHERE c."screenId" = s.id);

-- Lo viejo se va.
ALTER TABLE screens DROP COLUMN "groupId", DROP COLUMN "revokedAt";
DROP TABLE screen_pin_cessions;
DROP TABLE screen_group_programs;
DROP TABLE screen_group_specialties;
DROP TABLE screen_group_services;
DROP TABLE screen_groups;
DROP TABLE screen_pins;

COMMIT;
