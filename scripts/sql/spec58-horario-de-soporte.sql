-- SPEC-58: el horario del soporte, que ahora fija el dueño. Solo agrega: no
-- cambia ni borra datos. Sin fila rige el de siempre (lunes a viernes, 8 a 12 y
-- 2 a 6, sin festivos), y fuera de ese horario no se reciben tickets.
--
-- Orden (fuera de dev; en dev, `synchronize` la crea al arrancar):
--   1. Correr este archivo:  psql -v ON_ERROR_STOP=1 -U <usuario> -d <base> -f ...
--   2. Arrancar la API con el código de la SPEC-58.
--
-- Se puede correr varias veces.
CREATE TABLE IF NOT EXISTS support_hours (
  id integer PRIMARY KEY,
  week jsonb NOT NULL,
  "closedOnHolidays" boolean NOT NULL,
  "specialDays" jsonb NOT NULL,
  "ringOffHours" boolean NOT NULL,
  "acceptsOffHours" boolean NOT NULL DEFAULT false,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
