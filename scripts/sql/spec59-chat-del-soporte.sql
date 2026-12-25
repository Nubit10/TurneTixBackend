-- SPEC-59: el saludo automático del soporte. Solo agrega una columna: no cambia
-- ni borra datos.
--
-- Orden (fuera de dev; en dev, `synchronize` la crea al arrancar):
--   1. Correr este archivo:  psql -v ON_ERROR_STOP=1 -U <usuario> -d <base> -f ...
--   2. Arrancar la API con el código de la SPEC-59.
--
-- Se puede correr varias veces.
ALTER TABLE support_messages
  ADD COLUMN IF NOT EXISTS "isAutomatic" boolean NOT NULL DEFAULT false;
