-- SPEC-54: se quita el ingreso con el usuario del sistema del negocio (SPEC-33).
-- BORRA COLUMNAS Y UNA TABLA: no tiene vuelta atrás sin la copia de seguridad.
--
-- Orden (fuera de dev; en dev, `synchronize` borra las columnas al arrancar):
--   1. Ver qué personas entraban con el otro sistema. Van a necesitar una
--      contraseña nueva, que el administrador les pone en Usuarios:
--        SELECT "businessId", username, "externalUsername"
--          FROM users WHERE "authSource" = 'EXTERNAL';
--   2. Parar la API.
--   3. Copia de seguridad:  pg_dump -U <usuario> <base> > antes-de-spec54.sql
--   4. Correr este archivo:  psql -v ON_ERROR_STOP=1 -U <usuario> -d <base> -f ...
--   5. Arrancar la API con el código de la SPEC-54.
--
-- Se puede correr varias veces. Las cuentas siguen; solo cambia cómo entran.
BEGIN;

ALTER TABLE users
  DROP COLUMN IF EXISTS "authSource",
  DROP COLUMN IF EXISTS "externalUsername";
DROP TYPE IF EXISTS users_authsource_enum;

DROP TABLE IF EXISTS identity_providers;
DROP TYPE IF EXISTS identity_providers_kind_enum;

COMMIT;
