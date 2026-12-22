/**
 * LOS ADAPTADORES DE AGENDA (SPEC-40). El motor del conector (ciclo,
 * horario, "Probar", protección del 50 %, avisos) es uno solo; cada
 * adaptador sabe hablar con UN sistema y devuelve las citas de un día ya en
 * la forma de DigiTurno, sin guardar nada.
 */
import type { IntegrationConnector } from '../entities/integration-connector.entity';
import type { ConnectorSecrets } from '../helpers/connector-config';
import type {
  MappedAppointment,
  MappingError,
} from '../helpers/connector-mapping';

export const ADAPTERS = ['generic', 'saludplus'] as const;
export type AdapterKind = (typeof ADAPTERS)[number];

/** Un médico del otro sistema que DigiTurno no sabe quién es (SPEC-40, D2). */
export interface UnlinkedProfessional {
  externalUserId: string;
  name: string;
  appointments: number;
}

/** Lo que el conector leyó de un día. */
export interface DayRead {
  date: string;
  received: number;
  items: MappedAppointment[];
  /** Vinieron pero con estado "ignorar" o sin poderse leer: no se cancelan. */
  keep: string[];
  ignored: number;
  otherDay: number;
  errors: MappingError[];
  /** SPEC-40: médicos sin enlazar (solo adaptadores que los conocen). */
  unlinked?: UnlinkedProfessional[];
  /** SPEC-40: citas que esperan el detalle del paciente (siguiente ciclo). */
  pendingPatient?: number;
}

export interface AdapterRun {
  connector: IntegrationConnector;
  secrets: ConnectorSecrets;
  /** "Probar": una página y pocos detalles, y no se guarda nada. */
  preview: boolean;
}

export interface AgendaAdapter {
  readonly kind: AdapterKind;
  readDay(run: AdapterRun, date: string, timeZone: string): Promise<DayRead>;
  /** Al guardar o borrar el conector: olvida tokens guardados en memoria. */
  forget(connectorId: string): void;
}
