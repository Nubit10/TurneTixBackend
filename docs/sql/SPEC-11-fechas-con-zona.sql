-- SPEC-11 — Fechas de registro con zona horaria.
--
-- Pasa a timestamptz las columnas createdAt/updatedAt que TypeORM creó como
-- `timestamp` sin zona, CONSERVANDO el instante de cada fila: los valores se
-- guardaron con now() en una base en UTC, así que se leen como UTC.
--
-- ORDEN: correr esto ANTES de desplegar las entidades con type 'timestamptz'.
-- Con synchronize (STAGE=dev), si la entidad cambia primero, TypeORM borra y
-- recrea la columna y se pierden las fechas.
--
-- Idempotente: solo convierte las columnas que sigan sin zona.
BEGIN;
DO $$
DECLARE
  col record;
BEGIN
  FOR col IN
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND data_type = 'timestamp without time zone'
      AND column_name IN ('createdAt', 'updatedAt')
      AND table_name IN (
        'businesses', 'users', 'services', 'offices', 'programs',
        'specialties', 'professionals', 'professional_programs',
        'professional_specialties', 'revoked_sessions', 'business_settings'
      )
  LOOP
    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN %I TYPE timestamptz USING %I AT TIME ZONE ''UTC''',
      col.table_name, col.column_name, col.column_name
    );
    RAISE NOTICE 'convertida %.%', col.table_name, col.column_name;
  END LOOP;
END $$;
COMMIT;
