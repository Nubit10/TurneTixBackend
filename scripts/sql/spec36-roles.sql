-- SPEC-36: el rol Operador pasa a Admisionista y nace el Portero.
--
-- Para TODA base que ya tenga usuarios (local, y la VPS cuando se suba).
-- Correr con la API APAGADA y ANTES de arrancar el código nuevo: si arranca
-- antes, `synchronize` (STAGE=dev) intenta rehacer el enum y falla, porque hay
-- usuarios con 'OPERATOR'. Después de esto, `synchronize` pone las columnas
-- nuevas (users.roomId, offices.roomId, services.isAdmissions,
-- tickets.roomId, tickets.registeredBy). Antes, copia de seguridad:
--   docker exec DigiTurnoDB pg_dump -U postgres -d digiturno -t users > respaldo-users.sql
-- Correr:
--   docker exec -i DigiTurnoDB psql -U postgres -d digiturno -v ON_ERROR_STOP=1 < scripts/sql/spec36-roles.sql

-- D7: los operadores pasan a Admisionista con sus mismas secciones y
-- contraseña (RENAME VALUE cambia el valor en todas las filas a la vez).
ALTER TYPE users_role_enum RENAME VALUE 'OPERATOR' TO 'ADMISSIONS';

-- D1: el portero (solo registra personas).
ALTER TYPE users_role_enum ADD VALUE IF NOT EXISTS 'PORTER';

-- La cuenta nueva sin rol explícito es Admisionista (antes Operador).
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'ADMISSIONS';
