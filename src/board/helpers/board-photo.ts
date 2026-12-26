/**
 * LA FOTO DE LA CARTELERA (SPEC-19; monolito: `estadoPantalla`,
 * `modulosVisiblesEnPantalla`, `medico-de-la-casilla.ts`). Pura: recibe lo
 * leído de la base y arma las casillas.
 */
import { deskLabel } from '../../admissions/helpers/desk-functions';
import { publicName } from '../../tickets/helpers/ticket-order';
import {
  type BusinessHours,
  shiftFromTimes,
  worksInBlock,
  type Block,
} from '../../appointments/helpers/booking-shift';
import { officeOnScreen } from '../../offices/helpers/office-number';
import { Shift } from '../../professionals/interfaces/shift';
import { seatOf } from '../../realtime/interfaces/realtime-event';
import { toMinutes } from '../../settings/helpers/shifts';
import { voiceIdOf } from '../../settings/helpers/voice';
import { shiftThatCounts } from '../../tickets/helpers/closing-time';
import {
  abbreviate,
  type Abbreviation,
  type BoardColumn,
  patientDataFor,
  shows,
} from './board-columns';
import { placeIcon, type PlaceIcon } from './place-icon';

export interface BoardSlot {
  officeId: string;
  officeName: string;
  officeNumber: number | null;
  seat: string;
  serviceId: string;
  /** SPEC-63: en una ventanilla, lo que hace (vacío si hace varias cosas). */
  serviceName: string;
  professionalId: string | null;
  professionalName: string | null;
  /** SPEC-42: el turno llamado; `null` = consultorio libre. */
  ticketId: string | null;
  calledAt: string | null;
  timesCalled: number;
  /** SPEC-39 (D2): "Ana P.", siempre que haya llamado con nombre. */
  publicName: string | null;
  /** SPEC-39 (D2): a dónde va: el nombre del consultorio, módulo o ventanilla. */
  place: string;
  /** SPEC-54: el dibujo del lugar; `null` en una ventanilla. */
  icon: PlaceIcon | null;
  /** SPEC-42: siempre que haya alguien llamado (null: turno viejo sin nombre). */
  patientName?: string | null;
  documentLast4?: string;
  program?: string;
  specialty?: string;
  /** Solo con alguien llamado: la identidad del llamado (SPEC-22, regla 8). */
  voiceId?: string;
  /** SPEC-36: una ventanilla de admisión dice de qué sala es (filtro por TV). */
  roomId?: string;
}

export interface PhotoOffice {
  id: string;
  /** El del panel: ordena las casillas. */
  name: string;
  number: number | null;
  /** SPEC-43: el que ve el paciente en lugar del nombre y el número. */
  screenName?: string | null;
  serviceId: string | null;
}

export interface PhotoDoctor {
  id: string;
  name: string;
  isActive: boolean;
  /** Cumple la regla de quién atiende (SPEC-08), con el consultorio del día. */
  attends: boolean;
  /** El consultorio de HOY (temporal o habitual). */
  officeId: string | null;
  usualShift: Shift | null;
}

/** La casilla de un llamado para el canal en vivo; `null` si está libre. */
export function calledSlot(slot: BoardSlot | null | undefined) {
  if (!slot?.ticketId || !slot.calledAt) return null;
  return {
    ...slot,
    ticketId: slot.ticketId,
    calledAt: slot.calledAt,
    patientName: slot.patientName ?? null,
  };
}

export interface PhotoCall {
  id: string;
  officeId: string;
  professionalId: string | null;
  serviceId: string;
  calledAt: Date;
  timesCalled: number;
  patientName: string | null;
  /** SPEC-39: el nombre aparte (admisión y ventanilla), para "Ana P.". */
  patientFirstName?: string | null;
  appointmentId: string | null;
}

export interface PhotoInput {
  /** Solo los consultorios en uso (activos, de servicio activo). */
  offices: readonly PhotoOffice[];
  serviceNames: ReadonlyMap<string, string>;
  doctors: readonly PhotoDoctor[];
  /** Citas de hoy no canceladas: médico y hora "HH:MM". */
  liveAppointments: ReadonlyArray<{ professionalId: string; time: string }>;
  /** Alguna cita registrada hoy, canceladas incluidas. */
  agendaLoaded: boolean;
  /** Turnos abiertos de hoy con consultorio y hora de llamado, del más viejo al más nuevo. */
  calls: readonly PhotoCall[];
  officesCalledToday: ReadonlySet<string>;
  hours: BusinessHours;
  /** "HH:MM" del negocio ahora. */
  now: string;
  columns: readonly BoardColumn[];
  abbreviations: readonly Abbreviation[];
  documents: ReadonlyMap<string, string | null>;
  programs: ReadonlyMap<string, readonly string[]>;
  specialties: ReadonlyMap<string, readonly string[]>;
  /** Consultorios de un servicio de fila compartida: libres, sin médico. */
  sharedOffices?: ReadonlySet<string>;
  /** SPEC-36: ventanilla de admisión → su sala. Se ven siempre. */
  deskRooms?: ReadonlyMap<string, string>;
  /** SPEC-63: ventanilla de admisión → los nombres de lo que hace. */
  deskFunctions?: ReadonlyMap<string, readonly string[]>;
}

/** Reglas 1–3: qué consultorios se ven hoy. */
export function visibleOffices(input: {
  offices: readonly PhotoOffice[];
  doctors: readonly PhotoDoctor[];
  withAppointments: ReadonlySet<string>;
  officesCalledToday: ReadonlySet<string>;
  agendaLoaded: boolean;
  /** SPEC-36: las ventanillas de admisión, siempre. */
  alwaysVisible?: ReadonlySet<string>;
}): PhotoOffice[] {
  const attending = input.doctors.filter((d) => d.attends && d.officeId);
  const withAppointments = new Set(
    attending
      .filter((d) => input.withAppointments.has(d.id))
      .map((d) => d.officeId as string),
  );
  const withDoctor = new Set(attending.map((d) => d.officeId as string));
  return input.offices
    .filter(
      (o) =>
        withAppointments.has(o.id) ||
        input.officesCalledToday.has(o.id) ||
        input.alwaysVisible?.has(o.id) ||
        (!input.agendaLoaded && withDoctor.has(o.id)),
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
}

/** La jornada que corre: antes del fin de la mañana, mañana. */
export function blockNow(now: string, hours: BusinessHours): Block {
  const minutes = toMinutes(now);
  const end = toMinutes(hours.morningEnd);
  if (!Number.isFinite(minutes) || !Number.isFinite(end)) return Shift.MORNING;
  return minutes < end ? Shift.MORNING : Shift.AFTERNOON;
}

/** Regla 6: quién rotula la casilla libre de un consultorio. */
export function labelDoctor<T extends { id: string }>(
  ofOffice: readonly T[],
  block: Block,
  shiftOf: (doctor: T) => Shift,
): T | undefined {
  if (ofOffice.length <= 1) return ofOffice[0];
  return (
    ofOffice.find((d) => shiftOf(d) === block) ??
    ofOffice.find((d) => worksInBlock(shiftOf(d), block)) ??
    ofOffice[0]
  );
}

const onlyOne = (list?: readonly string[]) =>
  list && list.length === 1 ? list[0] : null;

export function buildPhoto(input: PhotoInput): BoardSlot[] {
  const timesOf = new Map<string, string[]>();
  for (const a of input.liveAppointments)
    timesOf.set(a.professionalId, [
      ...(timesOf.get(a.professionalId) ?? []),
      a.time,
    ]);
  const withAppointments = new Set(timesOf.keys());
  const offices = visibleOffices({
    offices: input.offices,
    doctors: input.doctors,
    withAppointments,
    officesCalledToday: input.officesCalledToday,
    agendaLoaded: input.agendaLoaded,
    alwaysVisible: new Set(input.deskRooms?.keys() ?? []),
  });
  const roomOf = (officeId: string) => input.deskRooms?.get(officeId);
  const deskFields = (officeId: string) => {
    const roomId = roomOf(officeId);
    return roomId ? { roomId } : {};
  };

  const nameOf = new Map(input.doctors.map((d) => [d.id, d.name]));
  // Rotulan: activos que atienden; con agenda cargada, solo los que hoy tienen citas.
  const labelers = input.doctors.filter(
    (d) =>
      d.isActive &&
      d.attends &&
      (!input.agendaLoaded || withAppointments.has(d.id)),
  );
  const block = blockNow(input.now, input.hours);
  const shiftOf = (d: PhotoDoctor) =>
    shiftThatCounts({
      shiftOfDay: shiftFromTimes(timesOf.get(d.id) ?? [], input.hours),
      usualShift: d.usualShift,
    });
  const labelOf = (officeId: string) =>
    input.sharedOffices?.has(officeId) || roomOf(officeId)
      ? undefined
      : labelDoctor(
          labelers.filter((d) => d.officeId === officeId),
          block,
          shiftOf,
        );

  // El último llamado de cada puesto; el Map conserva el orden del primero.
  const lastBySeat = new Map<string, PhotoCall>();
  for (const call of input.calls)
    lastBySeat.set(seatOf(call.officeId, call.professionalId), call);
  const callsByOffice = new Map<string, PhotoCall[]>();
  for (const call of lastBySeat.values())
    callsByOffice.set(call.officeId, [
      ...(callsByOffice.get(call.officeId) ?? []),
      call,
    ]);

  const { columns } = input;
  const catalogOf = (professionalId: string | null) => ({
    program: professionalId
      ? onlyOne(input.programs.get(professionalId))
      : null,
    specialty: professionalId
      ? onlyOne(input.specialties.get(professionalId))
      : null,
  });
  const serviceNameOf = (serviceId: string, officeId: string) =>
    deskLabel(
      input.deskFunctions?.get(officeId),
      input.serviceNames.get(serviceId) ?? '',
    );
  // SPEC-52: el programa y la especialidad, con la abreviatura de Ajustes.
  const doctorFields = (professionalId: string | null) => {
    const { program, specialty } = catalogOf(professionalId);
    return {
      ...(shows(columns, 'program') && program
        ? { program: abbreviate(program, input.abbreviations) }
        : {}),
      ...(shows(columns, 'specialty') && specialty
        ? { specialty: abbreviate(specialty, input.abbreviations) }
        : {}),
    };
  };

  const iconOf = (
    office: PhotoOffice,
    serviceName: string,
    professionalId: string | null,
  ) => {
    const { program, specialty } = catalogOf(professionalId);
    const isCounter =
      Boolean(roomOf(office.id)) || !!input.sharedOffices?.has(office.id);
    return placeIcon(
      [serviceName, office.name, office.screenName, program, specialty],
      isCounter,
    );
  };

  return offices.flatMap((office): BoardSlot[] => {
    const shown = officeOnScreen(office);
    const base = {
      officeId: office.id,
      officeName: shown.name,
      officeNumber: shown.number,
      place: shown.name,
    };
    const calls = callsByOffice.get(office.id) ?? [];
    if (calls.length > 0)
      return calls.map((call) => ({
        ...base,
        publicName: publicName(call.patientName, call.patientFirstName),
        seat: seatOf(office.id, call.professionalId),
        serviceId: call.serviceId,
        serviceName: serviceNameOf(call.serviceId, office.id),
        professionalId: call.professionalId,
        professionalName: call.professionalId
          ? (nameOf.get(call.professionalId) ?? null)
          : null,
        icon: iconOf(
          office,
          serviceNameOf(call.serviceId, office.id),
          call.professionalId,
        ),
        ticketId: call.id,
        calledAt: call.calledAt.toISOString(),
        timesCalled: call.timesCalled,
        // SPEC-42: es la única forma de llamar a la persona.
        patientName: call.patientName?.trim() || null,
        ...patientDataFor(columns, {
          document: call.appointmentId
            ? input.documents.get(call.appointmentId)
            : null,
        }),
        ...deskFields(office.id),
        ...doctorFields(call.professionalId),
        voiceId: voiceIdOf({
          seat: seatOf(office.id, call.professionalId),
          ticketId: call.id,
          timesCalled: call.timesCalled,
          calledAt: call.calledAt.toISOString(),
        }),
      }));

    const doctor = labelOf(office.id) ?? null;
    const serviceId = office.serviceId ?? '';
    return [
      {
        ...base,
        publicName: null,
        seat: office.id,
        serviceId,
        serviceName: serviceNameOf(serviceId, office.id),
        professionalId: doctor?.id ?? null,
        professionalName: doctor?.name ?? null,
        icon: iconOf(
          office,
          serviceNameOf(serviceId, office.id),
          doctor?.id ?? null,
        ),
        ticketId: null,
        calledAt: null,
        timesCalled: 0,
        ...doctorFields(doctor?.id ?? null),
        ...deskFields(office.id),
      },
    ];
  });
}
