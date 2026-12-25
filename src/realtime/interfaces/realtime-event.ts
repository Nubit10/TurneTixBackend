/**
 * Lo que viaja por el canal en vivo (SPEC-18; monolito: `lib/realtime/hub.ts`
 * y `canal.ts`). Nombres en inglés (glosario en `docs/MIGRACION.md`).
 *
 * Nada del paciente (D2), salvo lo que la cartelera muestra: la casilla de
 * `ticket.called` lleva SIEMPRE el nombre (SPEC-42: es la forma de llamar) y
 * los 4 dígitos del documento SOLO si una columna activa los pide (SPEC-19,
 * regla 13). Lo demás, solo QUÉ cambió.
 */

/** La casilla de un llamado (como `BoardSlot` de SPEC-19). */
export interface Slot {
  officeId: string;
  officeName: string;
  /** Número efectivo del consultorio (SPEC-04), o null. */
  officeNumber: number | null;
  /** `${officeId}:${professionalId}`, o el consultorio si no hay médico. */
  seat: string;
  /** SPEC-36: una ventanilla de admisión dice su sala (solo la ven sus TV). */
  roomId?: string;
  serviceId: string;
  serviceName: string;
  professionalId: string | null;
  professionalName: string | null;
  /** SPEC-42: el turno llamado: distingue un llamado de otro. */
  ticketId: string;
  calledAt: string;
  timesCalled: number;
  /** SPEC-39: "Ana P." y a dónde va. */
  publicName?: string | null;
  place?: string;
  /** SPEC-42: siempre; null solo en un turno viejo sin nombre. */
  patientName: string | null;
  // Solo si una columna activa de la cartelera lo pide; si no, la clave no viene.
  documentLast4?: string;
  program?: string;
  specialty?: string;
  /** La identidad del llamado (SPEC-22, regla 8): la misma que `voice.id`. */
  voiceId?: string;
}

/** El logo del negocio (SPEC-24), como lo da `GET /brand`. */
export interface BrandLogo {
  url: string;
  width: number;
  height: number;
  bytes: number;
  format: string;
  updatedAt: string;
  lowResolution: boolean;
}

/** Lo que se dice (SPEC-22): el televisor lo dice con su voz; no lo arma. */
export interface CallVoice {
  /** Repetir da otro; reconectar o la foto, el mismo: no se dice dos veces. */
  id: string;
  text: string;
  volume: number;
  bell: boolean;
  gender: 'female' | 'male';
  /** SPEC-53: la voz elegida del servidor; el televisor solo la nota en el audio. */
  speaker?: string;
  speed: number;
}

export type RealtimeEvent =
  /** Se llamó (o se repitió) un turno. `voice` solo si la voz está encendida. */
  | {
      type: 'ticket.called';
      slot: Slot;
      repeated: boolean;
      voice?: CallVoice;
    }
  /** "Probar en los TV" (SPEC-22): a todos los canales del negocio. */
  | { type: 'voice.test'; voice: CallVoice }
  /** El consultorio quedó libre. */
  | { type: 'office.freed'; officeId: string; seat: string }
  /** Cambió la fila de ese servicio y médico: quien la atiende la relee. */
  | { type: 'queue.changed'; serviceId: string; professionalId: string | null }
  /** Cambió algo de la cartelera sin un llamado: vuelve a pedir la foto. */
  | { type: 'board.changed' }
  /** Catálogos o ajustes: las pantallas vuelven a pedir su estado. */
  | { type: 'settings.changed' }
  /** Medianoche en la zona del negocio. */
  | { type: 'day.changed' }
  /**
   * Cambió el logo (SPEC-24) o el nombre del negocio (SPEC-45): las pantallas
   * los vuelven a pintar. Siempre van los dos.
   */
  | { type: 'brand.changed'; name: string; logo: BrandLogo | null }
  /**
   * Cambió algo de esos televisores en el panel (SPEC-30, regla 16): sala,
   * qué muestran, diseño o contenido. Cada uno vuelve a pedir su foto; a un
   * televisor solo le llega si está en la lista.
   */
  | { type: 'screen.changed'; screenIds: string[] }
  /**
   * SPEC-36: cambió la fila de admisiones de esas salas (registraron, editaron,
   * anularon, llamaron o cerraron). Solo para el personal: el portero y la
   * admisionista vuelven a pedir lo suyo. A los televisores no les llega.
   */
  | { type: 'admissions.changed'; roomIds: string[] }
  /**
   * SPEC-34: terminó una sincronización del conector (o falló 3 veces
   * seguidas). Solo para el panel; a los televisores no les llega.
   */
  | {
      type: 'connector.changed';
      status: 'ok' | 'failed' | 'stopped';
      failures: number;
      message: string | null;
    }
  /**
   * SPEC-55: cambió un ticket de soporte. Llega al dueño, a la persona que lo
   * abrió y a los administradores de su institución (`eventForPerson`), nunca a
   * los televisores. Dice qué pasó, no lo que se escribió.
   */
  | {
      type: 'support.changed';
      ticketId: string;
      change: SupportChange;
      userId: string | null;
      professionalId: string | null;
    };

export type SupportChange =
  'created' | 'asked' | 'answered' | 'priority' | 'closed';

/** El canal del dueño (SPEC-55): no es de ningún negocio. */
export const PLATFORM_CHANNEL = 'platform';

/** El soporte de otra persona del negocio no le llega a esta conexión. */
export function eventForPerson(
  event: RealtimeEvent,
  person: { userId?: string; professionalId?: string; seesAll?: boolean },
): RealtimeEvent | null {
  if (event.type !== 'support.changed' || person.seesAll) return event;
  const mine = person.userId
    ? event.userId === person.userId
    : person.professionalId !== undefined &&
      event.professionalId === person.professionalId;
  return mine ? event : null;
}

/**
 * Lo que pasa ahora mismo en el soporte y no se guarda (SPEC-59). Solo a las
 * conexiones que dicen de quién son: los televisores no lo reciben. Nunca lleva
 * lo que se está escribiendo.
 */
export type LiveSignal =
  /** Del otro lado escriben en ese ticket; `person`, quien lo abrió. */
  | { type: 'support.typing'; ticketId: string; person: string }
  /** Alguien abrió o cerró Turnetix. */
  | { type: 'support.presence'; person: string; online: boolean };

/** El dueño, para quien pide ayuda. */
export const SUPPORT_PERSON = 'support';

/** Quién es en las señales: el personal por su cuenta y el médico por su ficha. */
export const personKey = (of: {
  userId?: string | null;
  professionalId?: string | null;
}): string =>
  of.userId ? `user:${of.userId}` : `doctor:${of.professionalId ?? ''}`;

/** Lo que oye una persona de un negocio: sus tickets, y si el soporte está. */
export const signalForPerson = (
  signal: LiveSignal,
  me: { person: string; seesAll?: boolean },
): boolean =>
  signal.type === 'support.presence'
    ? signal.person === SUPPORT_PERSON
    : Boolean(me.seesAll) || signal.person === me.person;

export type ControlMessage =
  | { type: 'heartbeat' }
  | { type: 'channel.ready'; upToDate: boolean }
  | { type: 'session.closed' }
  /** Solo al televisor: lo desvincularon; vuelve al PIN y no reconecta (SPEC-20). */
  | { type: 'screen.unlinked' };

export type LiveMessage = RealtimeEvent | LiveSignal | ControlMessage;

export const HEARTBEAT: ControlMessage = { type: 'heartbeat' };
export const SESSION_CLOSED: ControlMessage = { type: 'session.closed' };
export const SCREEN_UNLINKED: ControlMessage = { type: 'screen.unlinked' };

/** El puesto de una casilla: un consultorio puede tener varios médicos. */
export const seatOf = (officeId: string, professionalId: string | null) =>
  professionalId ? `${officeId}:${professionalId}` : officeId;
