/**
 * Lo que viaja por el canal en vivo (SPEC-18; monolito: `lib/realtime/hub.ts`
 * y `canal.ts`). Nombres en inglés (glosario en `docs/MIGRACION.md`).
 *
 * Nada del paciente (D2), salvo lo que la cartelera muestra: la casilla de
 * `ticket.called` lleva el nombre o los 4 dígitos del documento SOLO si una
 * columna activa los pide (SPEC-19, regla 13). Lo demás, solo QUÉ cambió.
 */

/** La casilla de un llamado (como `BoardSlot` de SPEC-19), sin el id del turno. */
export interface Slot {
  officeId: string;
  officeName: string;
  /** Número efectivo del consultorio (SPEC-04), o null. */
  officeNumber: number | null;
  /** `${officeId}:${professionalId}`, o el consultorio si no hay médico. */
  seat: string;
  serviceId: string;
  serviceName: string;
  professionalId: string | null;
  professionalName: string | null;
  code: string;
  calledAt: string;
  timesCalled: number;
  /** El que sigue en la fila de ese médico: una previsión, no una promesa. */
  nextCode: string | null;
  // Solo si una columna activa de la cartelera lo pide; si no, la clave no viene.
  patientName?: string;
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
  /** Cambió el "próximo" de alguna casilla sin un llamado. */
  | { type: 'board.changed' }
  /** Catálogos o ajustes: las pantallas vuelven a pedir su estado. */
  | { type: 'settings.changed' }
  /** Medianoche en la zona del negocio. */
  | { type: 'day.changed' }
  /** Subieron o quitaron el logo (SPEC-24): las pantallas lo vuelven a pintar. */
  | { type: 'brand.changed'; logo: BrandLogo | null };

export type ControlMessage =
  | { type: 'heartbeat' }
  | { type: 'channel.ready'; upToDate: boolean }
  | { type: 'session.closed' }
  /** Solo al televisor: lo desvincularon; vuelve al PIN y no reconecta (SPEC-20). */
  | { type: 'screen.unlinked' };

export type LiveMessage = RealtimeEvent | ControlMessage;

export const HEARTBEAT: ControlMessage = { type: 'heartbeat' };
export const SESSION_CLOSED: ControlMessage = { type: 'session.closed' };
export const SCREEN_UNLINKED: ControlMessage = { type: 'screen.unlinked' };

/** El puesto de una casilla: un consultorio puede tener varios médicos. */
export const seatOf = (officeId: string, professionalId: string | null) =>
  professionalId ? `${officeId}:${professionalId}` : officeId;
