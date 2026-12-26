-- SPEC-61: cada televisor tiene una sola lista (screen_offices) con los
-- consultorios y las ventanillas que muestra. Pasa a esa lista lo que hoy
-- muestra cada uno, y quita `show`, `showAdmissions` y la sala de los
-- consultorios.
--
-- OBLIGATORIO ANTES DE ARRANCAR LA VERSIÓN NUEVA, también en dev: al arrancar
-- primero, `synchronize` borra las columnas y los televisores quedan vacíos.
-- La versión vieja no funciona después de correrlo. En orden: parar la API,
-- pg_dump, este archivo, y arrancar la versión nueva.
--
-- Se puede correr varias veces: sin la columna `show` no hace nada.
--
--   docker exec -i DigiTurnoDB psql -v ON_ERROR_STOP=1 -U postgres -d digiturno < scripts/sql/spec61-una-lista-por-televisor.sql

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'screens' AND column_name = 'show'
  ) THEN
    RAISE NOTICE 'SPEC-61: ya estaba hecho.';
    RETURN;
  END IF;

  -- Una lista que quedó guardada sin "Elegir consultorios" no se usaba.
  DELETE FROM screen_offices so
  USING screens s
  WHERE s.id = so."screenId" AND s.show <> 'offices';

  -- Consultorios. Una ventanilla es del servicio Admisiones y tiene sala.
  INSERT INTO screen_offices ("screenId", "officeId")
  SELECT s.id, o.id
  FROM screens s
  JOIN offices o ON o."businessId" = s."businessId"
  LEFT JOIN services v ON v.id = o."serviceId"
  WHERE NOT (COALESCE(v."isAdmissions", false) AND o."roomId" IS NOT NULL)
    AND (s.show = 'all' OR (s.show = 'room' AND o."roomId" = s."roomId"))
  ON CONFLICT DO NOTHING;

  -- Las ventanillas de su sala, si las mostraba.
  INSERT INTO screen_offices ("screenId", "officeId")
  SELECT s.id, o.id
  FROM screens s
  JOIN offices o ON o."businessId" = s."businessId" AND o."roomId" = s."roomId"
  JOIN services v ON v.id = o."serviceId" AND v."isAdmissions"
  WHERE s."showAdmissions"
  ON CONFLICT DO NOTHING;

  -- Un consultorio ya no tiene sala; una ventanilla, sí.
  UPDATE offices o
  SET "roomId" = NULL
  WHERE o."roomId" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM services v WHERE v.id = o."serviceId" AND v."isAdmissions"
    );

  ALTER TABLE screens DROP COLUMN show, DROP COLUMN "showAdmissions";
  DROP TYPE screens_show_enum;
END $$;

COMMIT;
