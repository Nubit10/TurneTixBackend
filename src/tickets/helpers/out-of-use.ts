/**
 * DEJAR FUERA DE USO CON GENTE EN LA SALA (SPEC-46; monolito:
 * `reglas-catalogo`). Desactivar es decisión del administrador y las citas
 * programadas no lo impiden: se ocultan y vuelven al reactivar. Lo único que lo
 * impide es un paciente que YA está en la sala con su turno abierto hoy:
 * apagarlo a mitad lo dejaría esperando a alguien que ya no lo puede llamar.
 */
import { EntityManager, In, IsNull } from 'typeorm';
import { todayIn } from '../../appointments/helpers/local-time';
import { Business } from '../../businesses/entities/business.entity';
import { TemporaryOfficeAssignment } from '../../office-assignments/entities/temporary-office-assignment.entity';
import { officeIdOn } from '../../office-assignments/helpers/office-of-day';
import { Professional } from '../../professionals/entities/professional.entity';
import { Ticket } from '../entities/ticket.entity';
import { TicketStatus } from '../interfaces/ticket-status';
import { OPEN } from './calls';

/** Con su turno sin cerrar: esperando, llamado o en atención. */
export const NOT_CLOSED: readonly TicketStatus[] = [
  TicketStatus.WAITING,
  ...OPEN,
];

/** Un médico y cuántos pacientes suyos esperan hoy en la sala. */
export interface DoctorWaiting {
  name: string;
  waiting: number;
}

// --- Los motivos (puros): el mensaje, o null si se puede ---

const patients = (n: number) => (n === 1 ? '1 paciente' : `${n} pacientes`);

export function whyOfficeCannotClose(
  office: string,
  attending: boolean,
  doctors: readonly DoctorWaiting[],
): string | null {
  if (attending)
    return `No se puede desactivar ${office}: ahí están atendiendo a alguien. Espera a que cierren su atención.`;
  const busy = doctors.filter((d) => d.waiting > 0);
  if (busy.length === 0) return null;
  const total = busy.reduce((sum, d) => sum + d.waiting, 0);
  const names = busy.map((d) => d.name).join(', ');
  return `No se puede desactivar ${office}: ${patients(total)} de ${names} ${total === 1 ? 'está' : 'están'} en la sala esperando. Atiéndelos o ciérralos y vuelve a intentarlo.`;
}

export function whyServiceCannotClose(
  service: string,
  open: number,
): string | null {
  if (open === 0) return null;
  return `No se puede desactivar ${service}: ${patients(open)} ${open === 1 ? 'tiene' : 'tienen'} turno abierto hoy en la sala. Atiéndelos o ciérralos y vuelve a intentarlo.`;
}

export function whyDoctorCannotClose(
  doctor: string,
  open: number,
): string | null {
  if (open === 0) return null;
  return `${doctor} tiene ${patients(open)} sin cerrar hoy. Cierra su atención antes de desactivarlo.`;
}

/** Pasar un médico, o los de un consultorio, a algo que está desactivado. */
export function whyCannotMoveToUnused(move: {
  who: string;
  destination: string;
  inUse: boolean;
  open: number;
}): string | null {
  if (move.inUse || move.open === 0) return null;
  return `No se puede pasar ${move.who} a ${move.destination}: está desactivado y hay ${patients(move.open)} sin cerrar hoy. Cierra su atención primero.`;
}

export function whyNeedsDoctor(service: string, open: number): string | null {
  if (open === 0) return null;
  return `${service} tiene ${patients(open)} en la fila sin médico. Atiéndelos antes de pasarlo a atención por cita, o nadie podría llamarlos.`;
}

// --- Lo que hay hoy ---

/** Hoy en la zona del negocio. */
export async function todayOf(
  m: EntityManager,
  businessId: string,
): Promise<string> {
  const { timeZone } = await m.findOneOrFail(Business, {
    where: { id: businessId },
    select: { id: true, timeZone: true },
  });
  return todayIn(timeZone);
}

/** Turnos de hoy sin cerrar de esos médicos. */
export async function openOfDoctors(
  m: EntityManager,
  businessId: string,
  professionalIds: readonly string[],
): Promise<number> {
  if (professionalIds.length === 0) return 0;
  return m.countBy(Ticket, {
    businessId,
    date: await todayOf(m, businessId),
    professionalId: In([...professionalIds]),
    status: In([...NOT_CLOSED]),
  });
}

/** Turnos de hoy sin cerrar de un servicio; con `withoutDoctor`, los de fila. */
export async function openOfService(
  m: EntityManager,
  businessId: string,
  serviceId: string,
  withoutDoctor = false,
): Promise<number> {
  return m.countBy(Ticket, {
    businessId,
    date: await todayOf(m, businessId),
    serviceId,
    status: In([...NOT_CLOSED]),
    ...(withoutDoctor ? { professionalId: IsNull() } : {}),
  });
}

/** Los médicos que atienden hoy en ese consultorio (temporal o habitual). */
async function doctorsTodayIn(
  m: EntityManager,
  businessId: string,
  officeId: string,
  today: string,
): Promise<Professional[]> {
  const [doctors, assignments] = await Promise.all([
    m.find(Professional, {
      where: { businessId },
      select: { id: true, name: true, officeId: true },
      order: { name: 'ASC' },
    }),
    m.findBy(TemporaryOfficeAssignment, { businessId, cancelledAt: IsNull() }),
  ]);
  return doctors.filter((d) => officeIdOn(d, assignments, today) === officeId);
}

/** Quién tiene gente en un consultorio: si ahí atienden ahora, y sus médicos. */
export async function peopleInOffice(
  m: EntityManager,
  businessId: string,
  officeId: string,
): Promise<{ attending: boolean; doctors: DoctorWaiting[]; open: number }> {
  const today = await todayOf(m, businessId);
  const doctors = await doctorsTodayIn(m, businessId, officeId, today);
  const [attending, tickets] = await Promise.all([
    m.existsBy(Ticket, {
      businessId,
      date: today,
      officeId,
      status: In([...OPEN]),
    }),
    doctors.length
      ? m.find(Ticket, {
          where: {
            businessId,
            date: today,
            professionalId: In(doctors.map((d) => d.id)),
            status: In([...NOT_CLOSED]),
          },
          select: { id: true, professionalId: true, status: true },
        })
      : ([] as Ticket[]),
  ]);
  return {
    attending,
    open: tickets.length,
    doctors: doctors.map((d) => ({
      name: d.name,
      waiting: tickets.filter(
        (t) => t.professionalId === d.id && t.status === TicketStatus.WAITING,
      ).length,
    })),
  };
}
