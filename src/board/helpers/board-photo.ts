/**
 * LA FOTO DE LA CARTELERA (SPEC-19; monolito: `estadoPantalla`,
 * `modulosVisiblesEnPantalla`, `medico-de-la-casilla.ts`). Pura: recibe lo
 * leído de la base y arma las casillas.
 */
import {
  type BusinessHours,
  shiftFromTimes,
  worksInBlock,
  type Block,
} from '../../appointments/helpers/booking-shift';
import { Shift } from '../../professionals/interfaces/shift';
import { seatOf } from '../../realtime/interfaces/realtime-event';
import { toMinutes } from '../../settings/helpers/shifts';
import { voiceIdOf } from '../../settings/helpers/voice';
import { shiftThatCounts } from '../../tickets/helpers/closing-time';
import { type QueueSpot, ticketOrder } from '../../tickets/helpers/queue';
import {
  abbreviate,
  type Abbreviation,
  type BoardColumn,
  patientDataFor,
  serviceShowIn,
  shows,
} from './board-columns';

export interface BoardSlot {
  officeId: string;
  officeName: string;
  officeNumber: number | null;
  seat: string;
  serviceId: string;
  serviceName: string;
  professionalId: string | null;
  professionalName: string | null;
  code: string | null;
  calledAt: string | null;
  timesCalled: number;
  nextCode: string | null;
  patientName?: string;
  documentLast4?: string;
  program?: string;
  specialty?: string;
  /** Solo con código: la identidad del llamado (SPEC-22, regla 8). */
  voiceId?: string;
}

export interface PhotoOffice {
  id: string;
  name: string;
  number: number | null;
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

export interface PhotoCall {
  officeId: string;
  professionalId: string | null;
  serviceId: string;
  code: string;
  calledAt: Date;
  timesCalled: number;
  patientName: string | null;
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
  waiting: ReadonlyArray<QueueSpot & { professionalId: string }>;
  officesCalledToday: ReadonlySet<string>;
  hours: BusinessHours;
  /** "HH:MM" del negocio ahora. */
  now: string;
  columns: readonly BoardColumn[];
  abbreviations: readonly Abbreviation[];
  documents: ReadonlyMap<string, string>;
  programs: ReadonlyMap<string, readonly string[]>;
  specialties: ReadonlyMap<string, readonly string[]>;
  /** Consultorios de un servicio de fila compartida: libres, sin médico. */
  sharedOffices?: ReadonlySet<string>;
}

/** Reglas 1–3: qué consultorios se ven hoy. */
export function visibleOffices(input: {
  offices: readonly PhotoOffice[];
  doctors: readonly PhotoDoctor[];
  withAppointments: ReadonlySet<string>;
  officesCalledToday: ReadonlySet<string>;
  agendaLoaded: boolean;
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
  });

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
    input.sharedOffices?.has(officeId)
      ? undefined
      : labelDoctor(
          labelers.filter((d) => d.officeId === officeId),
          block,
          shiftOf,
        );

  // El primero de la fila de cada médico, con el orden de "Siguiente".
  const firstOf = new Map<string, QueueSpot>();
  for (const t of input.waiting) {
    const current = firstOf.get(t.professionalId);
    if (!current || ticketOrder(t, current) < 0)
      firstOf.set(t.professionalId, t);
  }
  const nextOf = (professionalId: string | null | undefined) =>
    professionalId ? (firstOf.get(professionalId)?.code ?? null) : null;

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
  const serviceLabel = (
    officeId: string,
    serviceId: string,
    professionalId: string | null,
  ) => {
    const plain = abbreviate(
      input.serviceNames.get(serviceId) ?? '',
      input.abbreviations,
    );
    const show = serviceShowIn(columns, officeId);
    if (!show) return plain;
    const { program, specialty } = catalogOf(professionalId);
    if (show === 'program') return program ?? plain;
    if (show === 'specialty') return specialty ?? plain;
    return program ?? specialty ?? plain;
  };
  const doctorFields = (professionalId: string | null) => {
    const { program, specialty } = catalogOf(professionalId);
    return {
      ...(shows(columns, 'program') && program ? { program } : {}),
      ...(shows(columns, 'specialty') && specialty ? { specialty } : {}),
    };
  };

  return offices.flatMap((office): BoardSlot[] => {
    const base = {
      officeId: office.id,
      officeName: office.name,
      officeNumber: office.number,
    };
    const calls = callsByOffice.get(office.id) ?? [];
    if (calls.length > 0)
      return calls.map((call) => ({
        ...base,
        seat: seatOf(office.id, call.professionalId),
        serviceId: call.serviceId,
        serviceName: serviceLabel(
          office.id,
          call.serviceId,
          call.professionalId,
        ),
        professionalId: call.professionalId,
        professionalName: call.professionalId
          ? (nameOf.get(call.professionalId) ?? null)
          : null,
        code: call.code,
        calledAt: call.calledAt.toISOString(),
        timesCalled: call.timesCalled,
        nextCode: call.professionalId
          ? nextOf(call.professionalId)
          : nextOf(labelOf(office.id)?.id),
        ...patientDataFor(columns, {
          name: call.patientName,
          document: call.appointmentId
            ? input.documents.get(call.appointmentId)
            : null,
        }),
        ...doctorFields(call.professionalId),
        voiceId: voiceIdOf({
          seat: seatOf(office.id, call.professionalId),
          code: call.code,
          timesCalled: call.timesCalled,
          calledAt: call.calledAt.toISOString(),
        }),
      }));

    const doctor = labelOf(office.id) ?? null;
    const serviceId = office.serviceId ?? '';
    return [
      {
        ...base,
        seat: office.id,
        serviceId,
        serviceName: serviceLabel(office.id, serviceId, doctor?.id ?? null),
        professionalId: doctor?.id ?? null,
        professionalName: doctor?.name ?? null,
        code: null,
        calledAt: null,
        timesCalled: 0,
        nextCode: nextOf(doctor?.id),
        ...doctorFields(doctor?.id ?? null),
      },
    ];
  });
}
