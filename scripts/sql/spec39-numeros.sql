-- SPEC-39: turnos con el nombre de la persona y un número de orden simple.
--
-- Fuera de dev, primero las columnas y el índice (en dev las crea TypeORM):
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS "number" integer;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS "queueRef" text;
CREATE UNIQUE INDEX IF NOT EXISTS tickets_business_date_queue_number_unique
  ON tickets ("businessId", "date", "queueRef", "number");

-- Regla 9: los turnos de HOY (en la zona de cada negocio) que nacieron antes
-- de SPEC-39 se numeran en su fila, en orden de llegada, después de los que
-- ya tengan número. Los de días anteriores quedan sin número ("Turno —").
-- Se puede correr más de una vez: solo toca los que no tienen número.
WITH today AS (
  SELECT id AS "businessId",
         to_char(now() AT TIME ZONE "timeZone", 'YYYY-MM-DD') AS day
  FROM businesses
),
pending AS (
  SELECT t.id,
         t."businessId",
         t.date,
         CASE
           WHEN t."professionalId" IS NOT NULL THEN 'professional:' || t."professionalId"
           WHEN t."roomId" IS NOT NULL THEN 'room:' || t."roomId"
           ELSE 'service:' || t."serviceId"
         END AS ref,
         t."arrivedAt"
  FROM tickets t
  JOIN today d ON d."businessId" = t."businessId" AND d.day = t.date
  WHERE t."number" IS NULL
),
numbered AS (
  SELECT p.id,
         p.ref,
         COALESCE((
           SELECT MAX(x."number") FROM tickets x
           WHERE x."businessId" = p."businessId" AND x.date = p.date AND x."queueRef" = p.ref
         ), 0)
         + ROW_NUMBER() OVER (PARTITION BY p."businessId", p.date, p.ref ORDER BY p."arrivedAt", p.id)
           AS n
  FROM pending p
)
UPDATE tickets t
SET "queueRef" = numbered.ref, "number" = numbered.n
FROM numbered
WHERE t.id = numbered.id;
