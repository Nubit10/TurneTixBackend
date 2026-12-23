/**
 * Disparadores de la base (SPEC-32): cada INSERT/UPDATE relevante de citas y
 * turnos, en un negocio con conexiones activas, deja una fila en
 * `integration_changes` DENTRO de la misma transacción. Así ningún camino
 * (panel, archivo, consultorio, ventanilla, fin de jornada, integración) se
 * escapa, y lo que se deshace no deja evento. Sin datos del paciente.
 */
export const CHANGE_TRIGGERS_SQL = `
CREATE OR REPLACE FUNCTION digiturno_appointment_change() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM integrations WHERE "businessId" = NEW."businessId" AND "isActive") THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.status IS NOT DISTINCT FROM NEW.status
     AND OLD."startsAt" IS NOT DISTINCT FROM NEW."startsAt"
     AND OLD."professionalId" IS NOT DISTINCT FROM NEW."professionalId"
     AND OLD."serviceId" IS NOT DISTINCT FROM NEW."serviceId"
     AND OLD."externalId" IS NOT DISTINCT FROM NEW."externalId" THEN
    RETURN NEW;
  END IF;
  INSERT INTO integration_changes ("businessId", source, op, before, after)
  VALUES (
    NEW."businessId", 'appointments', TG_OP,
    CASE WHEN TG_OP = 'UPDATE'
      THEN to_jsonb(OLD) - 'patientName' - 'patientDocument' - 'documentType'
        - 'patientFirstName' - 'patientKey' END,
    to_jsonb(NEW) - 'patientName' - 'patientDocument' - 'documentType'
      - 'patientFirstName' - 'patientKey'
  );
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION digiturno_ticket_change() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM integrations WHERE "businessId" = NEW."businessId" AND "isActive") THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.status IS NOT DISTINCT FROM NEW.status
     AND OLD."timesCalled" IS NOT DISTINCT FROM NEW."timesCalled" THEN
    RETURN NEW;
  END IF;
  INSERT INTO integration_changes ("businessId", source, op, before, after)
  VALUES (
    NEW."businessId", 'tickets', TG_OP,
    CASE WHEN TG_OP = 'UPDATE'
      THEN to_jsonb(OLD) - 'patientName' - 'patientFirstName' END,
    to_jsonb(NEW) - 'patientName' - 'patientFirstName'
  );
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS digiturno_appointment_change ON appointments;
CREATE TRIGGER digiturno_appointment_change
  AFTER INSERT OR UPDATE ON appointments
  FOR EACH ROW EXECUTE FUNCTION digiturno_appointment_change();

DROP TRIGGER IF EXISTS digiturno_ticket_change ON tickets;
CREATE TRIGGER digiturno_ticket_change
  AFTER INSERT OR UPDATE ON tickets
  FOR EACH ROW EXECUTE FUNCTION digiturno_ticket_change();
`;
