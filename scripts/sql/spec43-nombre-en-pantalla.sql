-- SPEC-43: el nombre del consultorio en la pantalla. No cambia ningún dato.
--
-- En dev la columna la crea `synchronize` al arrancar. Fuera de dev, correr
-- este archivo ANTES de desplegar. Se puede correr varias veces.

ALTER TABLE offices ADD COLUMN IF NOT EXISTS "screenName" text;
