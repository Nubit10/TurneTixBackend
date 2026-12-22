-- SPEC-42, fase 1: el prefijo del servicio deja de ser obligatorio.
--
-- En dev la columna la crea `synchronize` al arrancar. Fuera de dev, correr
-- este archivo ANTES de desplegar. Se puede correr varias veces.

ALTER TABLE services
  ADD COLUMN IF NOT EXISTS "prefixAuto" boolean NOT NULL DEFAULT false;
