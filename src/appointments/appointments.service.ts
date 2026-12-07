import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, MoreThan, Not, Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { assertAnySection } from '../auth/helpers/section-access';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { User } from '../auth/entities/user.entity';
import { Business } from '../businesses/entities/business.entity';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { isForeignKeyViolation } from '../common/helpers/is-foreign-key-violation';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import { Office } from '../offices/entities/office.entity';
import { effectiveNumber } from '../offices/helpers/office-number';
import { OfficeAssignmentsService } from '../office-assignments/office-assignments.service';
import { Professional } from '../professionals/entities/professional.entity';
import { PROFESSIONAL_NOT_FOUND } from '../professionals/professionals.service';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { QueueMode } from '../services/interfaces/queue-mode';
import { SettingsService } from '../settings/settings.service';
import { CancelAppointmentDto } from './dto/cancel-appointment.dto';
import { ChangeProfessionalDto } from './dto/change-professional.dto';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { ListAppointmentsDto } from './dto/list-appointments.dto';
import { RescheduleAppointmentDto } from './dto/reschedule-appointment.dto';
import {
  Appointment,
  APPOINTMENT_OF_DAY,
  APPOINTMENT_PROFESSIONAL_FK,
  APPOINTMENTS_MANUAL_SLOT,
} from './entities/appointment.entity';
import {
  CHANGED_MEANWHILE,
  changeRequestProblem,
  reportProfessionalOf,
  TicketToMove,
  whyNotCancel,
  whyNotChangeProfessional,
  whyNotReschedule,
} from './helpers/appointment-transitions';
import {
  AttendUse,
  ProfessionalInPlace,
  whyNotAttending,
} from './helpers/attends';
import {
  blockForBooking,
  blocksWithPatients,
  outsideShiftMessage,
  SHIFT_LABEL,
  shiftFromTimes,
  worksInBlock,
} from './helpers/booking-shift';
import { buildSchedule, ScheduleDoctor } from './helpers/schedule';
import {
  instantOf,
  isValidDate,
  todayIn,
  wallClockOf,
} from './helpers/local-time';
import { normalizeDocument } from './helpers/patient-document';
import {
  AppointmentOrigin,
  AppointmentStatus,
} from './interfaces/appointment-status';

export const APPOINTMENT_NOT_FOUND = 'La cita indicada no existe.';
const INVALID_DATE = 'Indica una fecha que exista, en formato AAAA-MM-DD.';
const NO_DOCUMENT = 'Ingresa el documento del paciente.';
const dayPassed = (date: string) =>
  `El ${date} ya pasó. Elige la fecha de hoy o una posterior.`;
const slotTaken = (name: string, time: string) =>
  `${name} ya tiene un paciente a las ${time}. Elige otra hora.`;
const alreadyBooked = (name: string, time: string) =>
  `Este paciente ya tiene registrada una cita con ${name} a las ${time} de ese día. Elige otra hora.`;
const otherShift = (name: string, label: string, date: string, time: string) =>
  `${name} atiende en ${label} y el ${date} no tiene pacientes en la otra, así que no se le puede agendar a las ${time}.`;
const sharedService = (name: string) =>
  `${name} atiende por ventanilla (orden de llegada), así que no lleva profesionales asignados.`;
const slotTakenForMove = (name: string, time: string) =>
  `${name} ya tiene un paciente a las ${time}; no se puede mover allí.`;
const samePatientThere = (name: string) =>
  `${name} ya tiene a este paciente a esa hora; no se puede mover allí.`;

/** Con lo que la regla "atiende" necesita: su servicio y su consultorio con el suyo. */
const PLACE = { service: true, office: { service: true } } as const;

/** El negocio de quien llama, con su zona horaria. */
interface Scope {
  businessId: string;
  timeZone: string;
}

/** Citas (SPEC-08). */
@Injectable()
export class AppointmentsService {
  private readonly logger = new Logger(AppointmentsService.name);

  constructor(
    @InjectRepository(Appointment)
    private readonly appointmentRepository: Repository<Appointment>,
    private readonly settingsService: SettingsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly officeAssignments: OfficeAssignmentsService,
  ) {}

  private get manager(): EntityManager {
    return this.appointmentRepository.manager;
  }

  /** Las del día (sin `date`, hoy), sin canceladas y solo de médicos que atienden. */
  async findAll(user: AuthenticatedUser, query: ListAppointmentsDto) {
    const scope = await this.scopeOf(user);
    const date = query.date ?? todayIn(scope.timeZone);
    ensureValidDate(date);
    const appointments = await this.appointmentRepository.find({
      where: {
        businessId: scope.businessId,
        date,
        status: Not(AppointmentStatus.CANCELLED),
        ...(query.professionalId
          ? { professionalId: query.professionalId }
          : {}),
        ...(query.serviceId ? { serviceId: query.serviceId } : {}),
      },
      order: { startsAt: 'ASC' },
    });
    const attending = await this.attendingIds(scope.businessId, date);
    return appointments
      .filter((a) => attending.has(a.professionalId))
      .map((a) => toPublicAppointment(a, scope.timeZone));
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateAppointmentDto,
    ip: string | null,
  ) {
    const scope = await this.scopeOf(user);
    const professional = await this.professionalOf(
      scope.businessId,
      dto.professionalId,
      dto.date,
    );
    this.ensureAttends(professional);
    ensureByProfessional(professional);
    const document = normalizeDocument(dto.patientDocument);
    if (!document) throw new BadRequestException(NO_DOCUMENT);
    const startsAt = await this.ensureSlot(scope, professional, dto);

    const fields = {
      patientName: dto.patientName,
      serviceId: professional.serviceId,
      status: AppointmentStatus.SCHEDULED,
      origin: AppointmentOrigin.MANUAL,
      createdBy: user.id,
    };
    const appointment = await this.writeSlot(professional, dto.time, () =>
      this.reactivateOrInsert(scope, professional, document, startsAt, {
        ...fields,
        date: dto.date,
      }),
    );

    await this.record(user, ip, EVENTS.CITA_CREADA, appointment.id, {
      appointmentId: appointment.id,
      date: dto.date,
      time: dto.time,
      professionalId: professional.id,
    });
    return toPublicAppointment(appointment, scope.timeZone);
  }

  async reschedule(
    user: AuthenticatedUser,
    id: string,
    dto: RescheduleAppointmentDto,
    ip: string | null,
  ) {
    const scope = await this.scopeOf(user);
    const appointment = await this.findInBusiness(scope.businessId, id);
    rejectIf(whyNotReschedule(appointment.status));

    const professional = await this.professionalOf(
      scope.businessId,
      dto.professionalId ?? appointment.professionalId,
      dto.date,
    );
    this.ensureAttends(professional);
    ensureByProfessional(professional);
    const startsAt = await this.ensureSlot(
      scope,
      professional,
      dto,
      appointment.id,
    );

    const result = await this.writeSlot(professional, dto.time, () =>
      this.appointmentRepository
        .createQueryBuilder()
        .update(Appointment)
        .set({
          // La ORIGINAL es la primera de todas, no la anterior.
          originalStartsAt:
            appointment.originalStartsAt ?? appointment.startsAt,
          startsAt,
          date: dto.date,
          professionalId: professional.id,
          serviceId: professional.serviceId,
          rescheduleCount: () => '"rescheduleCount" + 1',
          rescheduledAt: new Date(),
          rescheduledBy: user.id,
          rescheduleReason: dto.reason ?? null,
        })
        .where('id = :id AND status = :status', {
          id,
          status: AppointmentStatus.SCHEDULED,
        })
        .execute(),
    );
    if (!result.affected) await this.rejectChanged(id, whyNotReschedule);

    const saved = await this.findInBusiness(scope.businessId, id);
    await this.record(user, ip, EVENTS.CITA_REPROGRAMADA, id, {
      appointmentId: id,
      before: appointment.startsAt.toISOString(),
      after: saved.startsAt.toISOString(),
      count: saved.rescheduleCount,
      reason: saved.rescheduleReason,
      ...(professional.id !== appointment.professionalId
        ? { from: appointment.professionalId, to: professional.id }
        : {}),
    });
    return toPublicAppointment(saved, scope.timeZone);
  }

  async cancel(
    user: AuthenticatedUser,
    id: string,
    dto: CancelAppointmentDto,
    ip: string | null,
  ) {
    const scope = await this.scopeOf(user);
    const appointment = await this.findInBusiness(scope.businessId, id);
    rejectIf(whyNotCancel(appointment.status));

    // Condicionada al estado: si admisiones registra la llegada mientras
    // tanto, la cancelación no pisa el ARRIVED.
    const result = await this.appointmentRepository.update(
      { id, status: AppointmentStatus.SCHEDULED },
      {
        status: AppointmentStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelledBy: user.id,
        cancelReason: dto.reason ?? null,
      },
    );
    if (!result.affected) await this.rejectChanged(id, whyNotCancel);

    const saved = await this.findInBusiness(scope.businessId, id);
    await this.record(user, ip, EVENTS.CITA_CANCELADA, id, {
      appointmentId: id,
      startsAt: saved.startsAt.toISOString(),
      reason: saved.cancelReason,
    });
    return toPublicAppointment(saved, scope.timeZone);
  }

  /** Conserva la hora (viene del reporte) y no pasa por la parrilla. */
  async changeProfessional(
    user: AuthenticatedUser,
    id: string,
    dto: ChangeProfessionalDto,
    ip: string | null,
  ) {
    assertAnySection(user, 'appointments', 'agenda');
    const scope = await this.scopeOf(user);
    const appointment = await this.findInBusiness(scope.businessId, id);
    const target = await this.professionalOf(
      scope.businessId,
      dto.professionalId,
      appointment.date,
    );
    rejectIf(
      changeRequestProblem({
        current: appointment.professionalId,
        target: target.id,
        reason: dto.reason,
      }),
    );
    this.ensureAttends(target);
    const ticket = await this.ticketToMove(appointment);
    rejectIf(whyNotChangeProfessional(appointment.status, ticket));
    const time = wallClockOf(appointment.startsAt, scope.timeZone).time;
    await this.ensureFreeForMove(appointment, target, time);

    try {
      const result = await this.appointmentRepository.update(
        {
          id,
          status: appointment.status,
          professionalId: appointment.professionalId,
        },
        {
          reportProfessionalId: reportProfessionalOf(appointment),
          previousProfessionalId: appointment.professionalId,
          professionalId: target.id,
          serviceId: target.serviceId,
          reassignedAt: new Date(),
          reassignedBy: user.id,
          reassignReason: dto.reason,
        },
      );
      if (!result.affected) throw new BadRequestException(CHANGED_MEANWHILE);
    } catch (error) {
      if (isUniqueViolation(error, APPOINTMENT_OF_DAY))
        throw new BadRequestException(samePatientThere(target.name));
      if (isUniqueViolation(error, APPOINTMENTS_MANUAL_SLOT))
        throw new BadRequestException(slotTakenForMove(target.name, time));
      if (error instanceof HttpException) throw error;
      handleDBErrors(error, this.logger);
    }

    const saved = await this.findInBusiness(scope.businessId, id);
    await this.record(user, ip, EVENTS.CITA_REASIGNADA, id, {
      appointmentId: id,
      from: appointment.professionalId,
      to: target.id,
      reason: dto.reason,
    });
    return toPublicAppointment(saved, scope.timeZone);
  }

  /** A quién se puede pasar un paciente ese día, por servicio. */
  async targetProfessionals(user: AuthenticatedUser, date: string) {
    assertAnySection(user, 'appointments', 'agenda');
    const scope = await this.scopeOf(user);
    ensureValidDate(date);
    const [professionals, settings, ofDay] = await Promise.all([
      this.professionalsInPlace(scope.businessId, date),
      this.settingsService.ofBusiness(scope.businessId),
      this.appointmentRepository.find({
        where: {
          businessId: scope.businessId,
          date,
          status: Not(AppointmentStatus.CANCELLED),
        },
        select: { professionalId: true, startsAt: true },
      }),
    ]);

    const timesOf = new Map<string, string[]>();
    for (const a of ofDay) {
      const times = timesOf.get(a.professionalId) ?? [];
      times.push(wallClockOf(a.startsAt, scope.timeZone).time);
      timesOf.set(a.professionalId, times);
    }

    const groups = new Map<
      string,
      {
        serviceId: string;
        service: string;
        professionals: {
          id: string;
          name: string;
          office: string | null;
          shift: string;
        }[];
      }
    >();
    for (const p of professionals) {
      if (whyNotAttending(placeOf(p))) continue;
      const group = groups.get(p.serviceId) ?? {
        serviceId: p.serviceId,
        service: p.service?.name ?? '',
        professionals: [],
      };
      group.professionals.push({
        id: p.id,
        name: p.name,
        office: p.office?.name ?? null,
        shift: shiftFromTimes(timesOf.get(p.id) ?? [], settings) ?? p.shift,
      });
      groups.set(p.serviceId, group);
    }
    const byName = (a: { name: string }, b: { name: string }) =>
      a.name.localeCompare(b.name, 'es');
    return [...groups.values()]
      .map((g) => ({ ...g, professionals: g.professionals.sort(byName) }))
      .sort((a, b) => a.service.localeCompare(b.service, 'es'));
  }

  /** Admisiones: las de hoy y, aparte, las que vienen (para el que se equivocó de día). */
  async search(user: AuthenticatedUser, document: string) {
    const scope = await this.scopeOf(user);
    const wanted = normalizeDocument(document);
    if (!wanted) return { today: [], upcoming: [] };
    const today = todayIn(scope.timeZone);
    const base = { businessId: scope.businessId, patientDocument: wanted };
    const [ofToday, upcoming] = await Promise.all([
      this.appointmentRepository.find({
        where: {
          ...base,
          date: today,
          status: Not(AppointmentStatus.CANCELLED),
        },
        order: { startsAt: 'ASC' },
      }),
      this.appointmentRepository.find({
        where: {
          ...base,
          date: MoreThan(today),
          status: AppointmentStatus.SCHEDULED,
        },
        order: { startsAt: 'ASC' },
      }),
    ]);

    const places = await this.professionalsInPlace(scope.businessId, today, [
      ...new Set(ofToday.map((a) => a.professionalId)),
    ]);
    const placeById = new Map(places.map((p) => [p.id, p]));
    return {
      today: ofToday.map((a) => {
        const p = placeById.get(a.professionalId);
        return {
          ...toPublicAppointment(a, scope.timeZone),
          cannotAdmitReason: this.whyNot(p, 'admit'),
          // El turno llega con el módulo 6.
          ticketCode: null,
        };
      }),
      upcoming: upcoming.map((a) => toPublicAppointment(a, scope.timeZone)),
    };
  }

  /**
   * La parrilla del día (SPEC-09): médicos que atienden ese día (con su
   * consultorio del día) de servicios por profesional, sus citas vivas en
   * celdas, y lo que no cae en ninguna en `outsideHours`.
   */
  async schedule(user: AuthenticatedUser, date: string) {
    const scope = await this.scopeOf(user);
    ensureValidDate(date);
    const [settings, appointments, professionals] = await Promise.all([
      this.settingsService.ofBusiness(scope.businessId),
      this.appointmentRepository.find({
        where: {
          businessId: scope.businessId,
          date,
          status: Not(AppointmentStatus.CANCELLED),
        },
        order: { startsAt: 'ASC' },
      }),
      this.manager.find(Professional, {
        where: { businessId: scope.businessId },
        relations: PLACE,
      }),
    ]);
    const temporary = await this.withOfficeOfDay(
      scope.businessId,
      professionals,
      date,
    );

    const attending = professionals.filter((p) => !whyNotAttending(placeOf(p)));
    const attendingIds = new Set(attending.map((p) => p.id));
    const doctors: ScheduleDoctor[] = attending
      .filter((p) => p.service?.queueMode === QueueMode.BY_PROFESSIONAL)
      .map((p) => ({
        professionalId: p.id,
        name: p.name,
        shift: p.shift,
        serviceId: p.serviceId,
        service: p.service?.name ?? '',
        officeId: p.office?.id ?? null,
        office: p.office?.name ?? null,
        officeService: p.office?.service?.name ?? null,
        officeNumber: p.office ? effectiveNumber(p.office) : null,
        temporary: temporary.has(p.id),
      }));

    const visible = appointments.filter((a) =>
      attendingIds.has(a.professionalId),
    );
    const professionalNames = new Map(professionals.map((p) => [p.id, p.name]));
    const userIds = [
      ...new Set(visible.map((a) => a.reassignedBy).filter((id) => id)),
    ] as string[];
    const users = userIds.length
      ? await this.manager.find(User, {
          where: { id: In(userIds) },
          select: { id: true, fullName: true },
        })
      : [];
    const userNames = new Map(users.map((u) => [u.id, u.fullName]));

    const items = visible.map((a) => {
      const shown = toPublicAppointment(a, scope.timeZone);
      return {
        professionalId: a.professionalId,
        time: shown.time,
        value: {
          ...shown,
          // ARRIVED depende de su turno: llega con el módulo 6.
          cannotMoveReason:
            a.status === AppointmentStatus.ARRIVED
              ? null
              : whyNotChangeProfessional(a.status, null),
          previousProfessionalName: a.previousProfessionalId
            ? (professionalNames.get(a.previousProfessionalId) ?? null)
            : null,
          reassignedByName: a.reassignedBy
            ? (userNames.get(a.reassignedBy) ?? null)
            : null,
        },
      };
    });

    const { blocks, outsideHours } = buildSchedule({
      hours: settings,
      appointmentMinutes: settings.appointmentMinutes,
      doctors,
      items,
    });
    return {
      date,
      appointmentMinutes: settings.appointmentMinutes,
      blocks,
      outsideHours,
    };
  }

  /** Qué jornada trabaja HOY cada médico, por sus citas vivas de hoy. */
  async shiftsToday(user: AuthenticatedUser) {
    const scope = await this.scopeOf(user);
    const date = todayIn(scope.timeZone);
    const [settings, appointments] = await Promise.all([
      this.settingsService.ofBusiness(scope.businessId),
      this.appointmentRepository.find({
        where: {
          businessId: scope.businessId,
          date,
          status: Not(AppointmentStatus.CANCELLED),
        },
        select: { professionalId: true, startsAt: true },
      }),
    ]);
    const timesOf = new Map<string, string[]>();
    for (const a of appointments)
      timesOf.set(a.professionalId, [
        ...(timesOf.get(a.professionalId) ?? []),
        wallClockOf(a.startsAt, scope.timeZone).time,
      ]);
    const shifts = [...timesOf].flatMap(([professionalId, times]) => {
      const shift = shiftFromTimes(times, settings);
      return shift ? [{ professionalId, shift }] : [];
    });
    return { date, shifts };
  }

  // --- Reglas ---

  /**
   * La cita tiene que caber: día no pasado, dentro de una jornada, jornada del
   * médico (las citas que ya tiene ese día SUMAN) y minuto libre. La misma al
   * agendar y al reprogramar. Devuelve el instante.
   */
  private async ensureSlot(
    scope: Scope,
    professional: Professional,
    slot: { date: string; time: string },
    ignoreId?: string,
  ): Promise<Date> {
    const { date, time } = slot;
    ensureValidDate(date);
    if (date < todayIn(scope.timeZone))
      throw new BadRequestException(dayPassed(date));

    const settings = await this.settingsService.ofBusiness(scope.businessId);
    const block = blockForBooking(time, settings);
    if (!block)
      throw new BadRequestException(outsideShiftMessage(time, settings));

    const ofDay = await this.appointmentRepository.find({
      where: {
        businessId: scope.businessId,
        professionalId: professional.id,
        date,
        status: Not(AppointmentStatus.CANCELLED),
      },
      select: { id: true, startsAt: true },
    });
    const others = ofDay.filter((a) => a.id !== ignoreId);
    const times = others.map(
      (a) => wallClockOf(a.startsAt, scope.timeZone).time,
    );
    if (
      !worksInBlock(professional.shift, block) &&
      !blocksWithPatients(times, settings).has(block)
    )
      throw new BadRequestException(
        otherShift(
          professional.name,
          SHIFT_LABEL[professional.shift],
          date,
          time,
        ),
      );

    const startsAt = instantOf(date, time, scope.timeZone);
    if (others.some((a) => a.startsAt.getTime() === startsAt.getTime()))
      throw new BadRequestException(slotTaken(professional.name, time));
    return startsAt;
  }

  /**
   * Agendar al paciente que tuvo esa misma cita cancelada la REACTIVA: la fila
   * cancelada sigue ocupando el único del día. Condicionada a que siga
   * cancelada; si está viva, el único lo rechaza más abajo.
   */
  private async reactivateOrInsert(
    scope: Scope,
    professional: Professional,
    document: string,
    startsAt: Date,
    fields: Partial<Appointment> & { date: string },
  ): Promise<Appointment> {
    const key = {
      businessId: scope.businessId,
      date: fields.date,
      patientDocument: document,
      professionalId: professional.id,
      startsAt,
    };
    const previous = await this.appointmentRepository.findOne({
      where: key,
      select: { id: true, status: true },
    });
    if (previous?.status === AppointmentStatus.CANCELLED) {
      const result = await this.appointmentRepository.update(
        { id: previous.id, status: AppointmentStatus.CANCELLED },
        {
          ...fields,
          cancelledAt: null,
          cancelledBy: null,
          cancelReason: null,
        },
      );
      if (result.affected)
        return this.findInBusiness(scope.businessId, previous.id);
    }
    return this.appointmentRepository.save(
      this.appointmentRepository.create({ ...key, ...fields }),
    );
  }

  /**
   * El cambio conserva la hora, así que en el destino puede chocar con el
   * mismo paciente (canceladas incluidas: siguen en el único del día) o, si
   * la cita es manual, con el cupo manual ya dado. Aviso temprano; el
   * respaldo son los índices.
   */
  private async ensureFreeForMove(
    appointment: Appointment,
    target: Professional,
    time: string,
  ): Promise<void> {
    const there = await this.appointmentRepository.find({
      where: {
        businessId: appointment.businessId,
        date: appointment.date,
        professionalId: target.id,
        startsAt: appointment.startsAt,
      },
      select: { patientDocument: true, status: true, origin: true },
    });
    if (there.some((a) => a.patientDocument === appointment.patientDocument))
      throw new BadRequestException(samePatientThere(target.name));
    const manualTaken = there.some(
      (a) =>
        a.origin === AppointmentOrigin.MANUAL &&
        a.status !== AppointmentStatus.CANCELLED,
    );
    if (appointment.origin === AppointmentOrigin.MANUAL && manualTaken)
      throw new BadRequestException(slotTakenForMove(target.name, time));
  }

  /** Escribe y traduce los choques de los índices a los mismos avisos. */
  private async writeSlot<T>(
    professional: Professional,
    time: string,
    write: () => Promise<T>,
  ): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error, APPOINTMENTS_MANUAL_SLOT))
        throw new BadRequestException(slotTaken(professional.name, time));
      if (isUniqueViolation(error, APPOINTMENT_OF_DAY))
        throw new BadRequestException(alreadyBooked(professional.name, time));
      if (isForeignKeyViolation(error, APPOINTMENT_PROFESSIONAL_FK))
        throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
      if (error instanceof HttpException) throw error;
      handleDBErrors(error, this.logger);
    }
  }

  /** La escritura condicionada no tocó nada: se relee para decir qué pasó. */
  private async rejectChanged(
    id: string,
    why: (status: AppointmentStatus) => string | null,
  ): Promise<never> {
    const now = await this.appointmentRepository.findOneByOrFail({ id });
    throw new BadRequestException(why(now.status) ?? CHANGED_MEANWHILE);
  }

  /** El médico ya viene con el consultorio de ese día (`professionalOf`). */
  private ensureAttends(professional: Professional) {
    rejectIf(whyNotAttending(placeOf(professional)));
  }

  private whyNot(professional: Professional | undefined, use: AttendUse) {
    if (!professional)
      return whyNotAttending(
        {
          professional: { name: '', isActive: false },
          service: null,
          office: null,
        },
        use,
      );
    return whyNotAttending(placeOf(professional), use);
  }

  /**
   * Pone a cada médico el consultorio en que atiende ESE día: el temporal
   * vigente, o el habitual (SPEC-09). Son copias leídas para decidir; esta
   * clase nunca guarda médicos, así que su ficha no se toca.
   */
  private async withOfficeOfDay(
    businessId: string,
    professionals: Professional[],
    date: string,
  ): Promise<Set<string>> {
    const temporaries = await this.officeAssignments.ofDay(businessId, date);
    const ids = [...new Set([...temporaries.values()].map((a) => a.officeId))];
    const offices = ids.length
      ? await this.manager.find(Office, {
          where: { id: In(ids), businessId },
          relations: { service: true },
        })
      : [];
    const byId = new Map(offices.map((o) => [o.id, o]));
    for (const p of professionals) {
      const assignment = temporaries.get(p.id);
      if (!assignment) continue;
      p.officeId = assignment.officeId;
      p.office = byId.get(assignment.officeId) ?? null;
    }
    return new Set(temporaries.keys());
  }

  /**
   * El turno del paciente que ya llegó (módulo 6): si sigue en espera se va
   * con él al cambiar de profesional. Hoy no hay turnos ni citas ARRIVED.
   */
  private ticketToMove(appointment: Appointment): Promise<TicketToMove | null> {
    void appointment;
    return Promise.resolve(null);
  }

  private async attendingIds(
    businessId: string,
    date: string,
  ): Promise<Set<string>> {
    const professionals = await this.professionalsInPlace(businessId, date);
    return new Set(
      professionals
        .filter((p) => !whyNotAttending(placeOf(p)))
        .map((p) => p.id),
    );
  }

  /** Con su servicio y el consultorio de ESE día. */
  private async professionalsInPlace(
    businessId: string,
    date: string,
    ids?: string[],
  ): Promise<Professional[]> {
    if (ids && ids.length === 0) return [];
    const professionals = await this.manager.find(Professional, {
      where: { businessId, ...(ids ? { id: In(ids) } : {}) },
      relations: PLACE,
    });
    await this.withOfficeOfDay(businessId, professionals, date);
    return professionals;
  }

  private async professionalOf(
    businessId: string,
    id: string,
    date: string,
  ): Promise<Professional> {
    const [professional] = await this.professionalsInPlace(businessId, date, [
      id,
    ]);
    if (!professional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    return professional;
  }

  /** Un id de otro negocio responde 404: no se delata que existe. */
  private async findInBusiness(
    businessId: string,
    id: string,
  ): Promise<Appointment> {
    const appointment = await this.appointmentRepository.findOneBy({
      businessId,
      id,
    });
    if (!appointment) throw new NotFoundException(APPOINTMENT_NOT_FOUND);
    return appointment;
  }

  private async scopeOf(user: AuthenticatedUser): Promise<Scope> {
    const businessId = requireBusiness(user);
    const business = await this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    return { businessId, timeZone: business.timeZone };
  }

  /** Sin nombre ni documento del paciente: el id basta. */
  private record(
    user: AuthenticatedUser,
    ip: string | null,
    type: (typeof EVENTS)[keyof typeof EVENTS],
    identifier: string,
    detail: Record<string, unknown>,
  ) {
    return this.securityEvents.record({
      ...signatureOf(user, ip),
      type,
      success: true,
      identifier,
      detail,
    });
  }
}

function rejectIf(problem: string | null) {
  if (problem) throw new BadRequestException(problem);
}

function ensureValidDate(date: string) {
  if (!isValidDate(date)) throw new BadRequestException(INVALID_DATE);
}

function ensureByProfessional(professional: Professional) {
  const service = professional.service;
  if (service && service.queueMode !== QueueMode.BY_PROFESSIONAL)
    throw new BadRequestException(sharedService(service.name));
}

function placeOf(professional: Professional): ProfessionalInPlace {
  const office = professional.office ?? null;
  return {
    professional: { name: professional.name, isActive: professional.isActive },
    service: professional.service
      ? {
          name: professional.service.name,
          isActive: professional.service.isActive,
        }
      : null,
    office: office
      ? {
          name: office.name,
          isActive: office.isActive,
          service: office.service
            ? { name: office.service.name, isActive: office.service.isActive }
            : null,
        }
      : null,
  };
}

const iso = (value: Date | null) => (value ? value.toISOString() : null);

export function toPublicAppointment(
  appointment: Appointment,
  timeZone: string,
) {
  const local = wallClockOf(appointment.startsAt, timeZone);
  return {
    id: appointment.id,
    patientDocument: appointment.patientDocument,
    documentType: appointment.documentType,
    patientName: appointment.patientName,
    professionalId: appointment.professionalId,
    serviceId: appointment.serviceId,
    date: appointment.date,
    time: local.time,
    startsAt: appointment.startsAt.toISOString(),
    status: appointment.status,
    origin: appointment.origin,
    procedure: appointment.procedure,
    cups: appointment.cups,
    createdAt: iso(appointment.createdAt),
    createdBy: appointment.createdBy,
    originalStartsAt: iso(appointment.originalStartsAt),
    rescheduleCount: appointment.rescheduleCount,
    rescheduledAt: iso(appointment.rescheduledAt),
    rescheduleReason: appointment.rescheduleReason,
    cancelledAt: iso(appointment.cancelledAt),
    cancelReason: appointment.cancelReason,
    previousProfessionalId: appointment.previousProfessionalId,
    reassignedAt: iso(appointment.reassignedAt),
    reassignReason: appointment.reassignReason,
  };
}
