-- SPEC-42, fase 2: se quitan el código y el número del turno y el prefijo del
-- servicio. BORRA COLUMNAS: no tiene vuelta atrás sin la copia de seguridad.
--
-- Orden (fuera de dev; en dev, `synchronize` las borra solo al arrancar):
--   1. Contar los usos viejos: scripts/sql/spec42-usos-viejos.sql
--   2. Parar la API.
--   3. Copia de seguridad:  pg_dump -U <usuario> <base> > antes-de-spec42-fase2.sql
--   4. Correr este archivo:  psql -v ON_ERROR_STOP=1 -U <usuario> -d <base> -f ...
--   5. Arrancar la API con el código de la fase 2.
--
-- Los turnos viejos conservan lo demás (persona, horas, consultorio, estado).
-- Las columnas de la cartelera y las piezas de la voz guardadas con `code` o
-- `number` no se tocan aquí: la API las cambia por el paciente al leerlas.
BEGIN;

-- Los índices que las usan se van con ellas.
ALTER TABLE tickets
  DROP COLUMN IF EXISTS "code",
  DROP COLUMN IF EXISTS "number",
  DROP COLUMN IF EXISTS "queueRef";

ALTER TABLE services
  DROP COLUMN IF EXISTS "prefix",
  DROP COLUMN IF EXISTS "prefixAuto";

COMMIT;
