-- SPEC-64: periodo gratuito de un cliente. Solo agrega una columna vacía.
--
-- Fuera de dev, antes de arrancar la API con el código de la SPEC-64 (en dev,
-- `synchronize` la crea al arrancar):
--   psql -v ON_ERROR_STOP=1 -U <usuario> -d <base> -f ...
--
-- Se puede correr varias veces.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS "trialEndsOn" date;
