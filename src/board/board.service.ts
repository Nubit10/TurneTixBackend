import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Not } from 'typeorm';
import { functionsByDesk } from '../admissions/helpers/desk-functions';
import { AppointmentsService } from '../appointments/appointments.service';
import { Appointment } from '../appointments/entities/appointment.entity';
import {
  todayIn,
  utcOffsetOf,
  wallClockOf,
} from '../appointments/helpers/local-time';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import { Business } from '../businesses/entities/business.entity';
import { currentFor } from '../common/helpers/catalog-name';
import { Office } from '../offices/entities/office.entity';
import {
  effectiveNumber,
  officeOnScreen,
} from '../offices/helpers/office-number';
import { ProfessionalProgram } from '../professionals/entities/professional-program.entity';
import { ProfessionalSpecialty } from '../professionals/entities/professional-specialty.entity';
import { RealtimeService } from '../realtime/realtime.service';
import { seatOf } from '../realtime/interfaces/realtime-event';
import { Service } from '../services/entities/service.entity';
import { QueueMode } from '../services/interfaces/queue-mode';
import {
  type CallVoice,
  callText,
  callVoice,
  deskVoice,
  storedVoice,
  type VoiceInput,
  voiceSays,
  type VoiceSettings,
} from '../settings/helpers/voice';
import { boardSettingsOf, SettingsService } from '../settings/settings.service';
import { Ticket } from '../tickets/entities/ticket.entity';
import { OPEN } from '../tickets/helpers/calls';
import { ticketOrder } from '../tickets/helpers/queue';
import { TicketStatus } from '../tickets/interfaces/ticket-status';
import {
  activeColumns,
  type BoardColumn,
  shows,
} from './helpers/board-columns';
import { type BoardSlot, buildPhoto } from './helpers/board-photo';
import { PhotoCache } from './helpers/photo-cache';

/** Lo que la cartelera necesita para pintarse, además de las casillas. */
export interface BoardSettingsView {
  columns: BoardColumn[];
  background: string;
  /** null = de fábrica o liso (SPEC-26). */
  backgroundKind: 'image' | 'video' | null;
  soundEnabled: boolean;
  volume: number;
  footerMessage: string;
}

export interface BoardPhoto {
  slots: BoardSlot[];
  settings: BoardSettingsView;
}

/** Lo guardado en la caché: la foto y, aparte, lo que la voz necesita. */
interface Loaded {
  photo: BoardPhoto;
  voice: VoiceSettings;
  /** Puesto → lo que dice su llamado; el nombre aunque la columna esté apagada. */
  voiceInputs: Map<string, VoiceInput>;
  /** SPEC-43: consultorios con nombre en pantalla. */
  named: ReadonlySet<string>;
  /** SPEC-36: las ventanillas de admisión (su voz dice siempre el nombre). */
  deskSeats: Set<string>;
  /** Para precalentar (SPEC-23 y SPEC-53). */
  places: PlacesOfDay;
  today: string;
  timeZone: string;
  serviceNames: Map<string, string>;
  programs: Map<string, string[]>;
  specialties: Map<string, string[]>;
}

/** Lo que se diría y con qué voz, sin `id` (SPEC-23: para precalentar). */
export interface SpokenText {
  text: string;
  speed: number;
  gender: VoiceSettings['gender'];
  speaker: VoiceSettings['speaker'];
}

/** Lo que falta para decir un llamado que todavía no se hace. */
interface PlacesOfDay {
  offices: Office[];
  shared: ReadonlySet<string>;
  /** Ventanilla de admisión → su sala. */
  deskRooms: ReadonlyMap<string, string>;
  /** SPEC-63: ventanilla → los nombres de lo que hace. */
  deskFunctions: ReadonlyMap<string, readonly string[]>;
  /** Médico → su nombre y el consultorio desde el que atiende hoy. */
  doctors: ReadonlyMap<string, { name: string; officeId: string | null }>;
}

/**
 * Una fila que llaman varias ventanillas: no se sabe cuál lo hará, y se prepara
 * a los primeros en cada una.
 */
const AHEAD_PER_DESK = 4;
const DESKS_AHEAD = 6;

const onlyOne = (list?: readonly string[]) =>
  list && list.length === 1 ? list[0] : null;

/** Lo que dirá la voz si llaman a esa persona desde ese consultorio (SPEC-53). */
function textFrom(loaded: Loaded, office: Office, ticket: Ticket): string {
  const { places, programs, specialties } = loaded;
  const isDesk = places.deskRooms.has(office.id);
  const voice = isDesk ? deskVoice(loaded.voice) : loaded.voice;
  const doctorId = ticket.professionalId;
  const shown = officeOnScreen(office);
  return callText(voice, {
    seat: seatOf(office.id, doctorId),
    officeId: office.id,
    officeName: shown.name,
    officeNumber: shown.number,
    placeByName: places.shared.has(office.id),
    namedOnScreen: loaded.named.has(office.id),
    hasFunctions: places.deskFunctions.has(office.id),
    serviceId: ticket.serviceId,
    serviceName: loaded.serviceNames.get(ticket.serviceId) ?? '',
    professionalName: doctorId
      ? (places.doctors.get(doctorId)?.name ?? null)
      : null,
    ticketId: ticket.id,
    timesCalled: 0,
    calledAt: null,
    patientName: voiceSays(voice, 'patient') ? ticket.patientName : null,
    patientFirstName: ticket.patientFirstName,
    program: doctorId ? onlyOne(programs.get(doctorId)) : null,
    specialty: doctorId ? onlyOne(specialties.get(doctorId)) : null,
  });
}

/**
 * La foto de la cartelera del día (SPEC-19): qué consultorios se ven, quién
 * atiende en cada uno y a quién llamó. Solo lee.
 */
@Injectable()
export class BoardService implements OnModuleDestroy {
  private readonly cache = new PhotoCache<Loaded>();
  private readonly stopListening: () => void;

  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly appointments: AppointmentsService,
    private readonly settings: SettingsService,
    realtime: RealtimeService,
  ) {
    this.stopListening = realtime.onPublish((businessId, events) => {
      // Un mensaje de soporte no cambia nada de la cartelera (SPEC-55).
      if (events.some((e) => e.type !== 'support.changed'))
        this.cache.invalidate(businessId);
    });
  }

  onModuleDestroy() {
    this.stopListening();
  }

  /** `GET /tickets/board`: la foto (de la caché) y la hora del servidor. */
  async photo(businessId: string) {
    const { photo, timeZone } = await this.cache.get(businessId, () =>
      this.load(businessId),
    );
    const now = new Date();
    return {
      ...photo,
      now: now.toISOString(),
      utcOffset: utcOffsetOf(now, timeZone),
    };
  }

  /**
   * La casilla de ese puesto, recién leída: el aviso `ticket.called` sale
   * ANTES de que el canal tire la caché, así que no se fía de ella.
   */
  async slotOf(
    businessId: string,
    officeId: string,
    professionalId: string | null,
  ): Promise<{ slot: BoardSlot; voice?: CallVoice } | null> {
    this.cache.invalidate(businessId);
    const loaded = await this.cache.get(businessId, () =>
      this.load(businessId),
    );
    const seat = seatOf(officeId, professionalId);
    const slot = loaded.photo.slots.find((s) => s.seat === seat && s.ticketId);
    if (!slot) return null;
    const input = loaded.voiceInputs.get(seat);
    const voice = loaded.deskSeats.has(seat)
      ? deskVoice(loaded.voice)
      : loaded.voice;
    return { slot, voice: input ? callVoice(voice, input) : undefined };
  }

  /**
   * La voz de un llamado cuyo consultorio no sale en la cartelera (SPEC-22):
   * la misma regla, leída aparte.
   */
  async voiceFor(
    businessId: string,
    input: Omit<VoiceInput, 'program' | 'specialty'> & {
      professionalId: string | null;
    },
  ): Promise<CallVoice | undefined> {
    const voice = storedVoice(
      (await this.settings.ofBusiness(businessId)).voice,
    );
    if (!voice.enabled) return undefined;
    const [programs, specialties] = await Promise.all([
      voiceSays(voice, 'program')
        ? this.programsOf(businessId)
        : new Map<string, string[]>(),
      voiceSays(voice, 'specialty')
        ? this.specialtiesOf(businessId)
        : new Map<string, string[]>(),
    ]);
    const doctor = input.professionalId;
    return callVoice(voice, {
      ...input,
      patientName: voiceSays(voice, 'patient') ? input.patientName : null,
      program: doctor ? onlyOne(programs.get(doctor)) : null,
      specialty: doctor ? onlyOne(specialties.get(doctor)) : null,
    });
  }

  /**
   * SPEC-53: lo que se diría al llamar a cada persona que espera hoy, desde el
   * consultorio o la ventanilla que le toca; primero, los que siguen en cada
   * fila. Es el mismo texto del llamado: mismo texto, mismo audio.
   */
  async upcomingVoices(businessId: string): Promise<SpokenText[]> {
    const loaded = await this.cache.get(businessId, () =>
      this.load(businessId),
    );
    if (!loaded.voice.enabled) return [];
    const waiting = await this.manager.find(Ticket, {
      where: {
        businessId,
        date: loaded.today,
        status: TicketStatus.WAITING,
      },
    });
    const queues = new Map<string, Ticket[]>();
    for (const ticket of waiting.sort(ticketOrder)) {
      const key =
        ticket.professionalId ??
        ticket.deskId ??
        ticket.roomId ??
        ticket.serviceId;
      queues.set(key, [...(queues.get(key) ?? []), ticket]);
    }
    const spoken: Array<{ position: number; text: string }> = [];
    for (const queue of queues.values())
      queue.forEach((ticket, position) =>
        this.placesFor(loaded, ticket, position).forEach((office) =>
          spoken.push({ position, text: textFrom(loaded, office, ticket) }),
        ),
      );
    const { speed, gender, speaker } = loaded.voice;
    return spoken
      .sort((a, b) => a.position - b.position)
      .map(({ text }) => ({ text, speed, gender, speaker }));
  }

  /** Desde dónde lo pueden llamar. */
  private placesFor(
    { photo, places }: Loaded,
    ticket: Ticket,
    position: number,
  ): Office[] {
    const doctorId = ticket.professionalId;
    if (doctorId) {
      // Si ya llamó hoy, desde ahí mismo.
      const officeId =
        photo.slots.find((s) => s.professionalId === doctorId && s.ticketId)
          ?.officeId ?? places.doctors.get(doctorId)?.officeId;
      return places.offices.filter((o) => o.id === officeId);
    }
    // SPEC-63: solo la llama la ventanilla a la que va.
    if (ticket.deskId)
      return places.offices.filter((o) => o.id === ticket.deskId);
    if (position >= AHEAD_PER_DESK) return [];
    return places.offices
      .filter((o) =>
        ticket.roomId
          ? places.deskRooms.get(o.id) === ticket.roomId
          : places.shared.has(o.id) && o.serviceId === ticket.serviceId,
      )
      .slice(0, DESKS_AHEAD);
  }

  private async load(businessId: string): Promise<Loaded> {
    const m = this.manager;
    const { timeZone } = await m.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    const today = todayIn(timeZone);
    const now = wallClockOf(new Date(), timeZone).time;

    const [
      settingsRow,
      offices,
      services,
      doctors,
      appointments,
      tickets,
      functions,
    ] = await Promise.all([
      this.settings.ofBusiness(businessId),
      m.find(Office, {
        where: { businessId, isActive: true },
        relations: { service: true },
      }),
      m.find(Service, {
        where: { businessId },
        select: { id: true, name: true, queueMode: true, isAdmissions: true },
      }),
      this.appointments.doctorsOfDay(businessId, today),
      m.find(Appointment, {
        where: { businessId, date: today },
        select: {
          id: true,
          professionalId: true,
          startsAt: true,
          status: true,
          patientDocument: true,
        },
      }),
      m.find(Ticket, {
        where: [
          // Abiertos y llamados: las casillas ocupadas.
          {
            businessId,
            date: today,
            status: In(OPEN),
            officeId: Not(IsNull()),
            calledAt: Not(IsNull()),
          },
          // Llamados alguna vez hoy: su consultorio se ve.
          { businessId, date: today, firstCalledAt: Not(IsNull()) },
        ],
      }),
      functionsByDesk(m, businessId),
    ]);
    const board = boardSettingsOf(settingsRow);
    const { columns } = board;
    const voice = storedVoice(settingsRow.voice);

    const inUse = offices.filter((o) => !o.service || o.service.isActive);
    const named = new Set(inUse.flatMap((o) => (o.screenName ? [o.id] : [])));
    const shared = new Set(
      inUse
        .filter((o) => o.service?.queueMode === QueueMode.SHARED)
        .map((o) => o.id),
    );
    // SPEC-36: las ventanillas de admisión, con su sala.
    const deskRooms = new Map(
      inUse.flatMap((o) =>
        o.service?.isAdmissions && o.roomId ? [[o.id, o.roomId] as const] : [],
      ),
    );

    const deskFunctions = new Map(
      [...functions].flatMap(([id, list]) =>
        deskRooms.has(id) ? [[id, list.map((f) => f.name)] as const] : [],
      ),
    );

    const live = appointments.filter(
      (a) => a.status !== AppointmentStatus.CANCELLED,
    );
    const calls = tickets
      .filter(
        (t) =>
          OPEN.includes(t.status) && t.officeId !== null && t.calledAt !== null,
      )
      .sort((a, b) => a.calledAt!.getTime() - b.calledAt!.getTime());
    const documents = shows(columns, 'document')
      ? new Map(appointments.map((a) => [a.id, a.patientDocument]))
      : new Map<string, string>();

    const [programs, specialties] = await Promise.all([
      shows(columns, 'program') || voiceSays(voice, 'program')
        ? this.programsOf(businessId)
        : new Map<string, string[]>(),
      shows(columns, 'specialty') || voiceSays(voice, 'specialty')
        ? this.specialtiesOf(businessId)
        : new Map<string, string[]>(),
    ]);
    const serviceNames = new Map(services.map((s) => [s.id, s.name]));

    const slots = buildPhoto({
      offices: inUse.map((o) => ({
        id: o.id,
        name: o.name,
        number: effectiveNumber(o),
        screenName: o.screenName,
        serviceId: o.serviceId,
      })),
      serviceNames,
      doctors: doctors.map(({ professional: p, attends }) => ({
        id: p.id,
        name: p.name,
        isActive: p.isActive,
        attends,
        officeId: p.officeId,
        usualShift: p.shift ?? null,
      })),
      liveAppointments: live.map((a) => ({
        professionalId: a.professionalId,
        time: wallClockOf(a.startsAt, timeZone).time,
      })),
      agendaLoaded: appointments.length > 0,
      calls: calls.map((t) => ({
        id: t.id,
        officeId: t.officeId!,
        professionalId: t.professionalId,
        serviceId: t.serviceId,
        calledAt: t.calledAt!,
        timesCalled: t.timesCalled,
        patientName: t.patientName,
        patientFirstName: t.patientFirstName,
        appointmentId: t.appointmentId,
      })),
      officesCalledToday: new Set(
        tickets.flatMap((t) =>
          t.firstCalledAt && t.officeId ? [t.officeId] : [],
        ),
      ),
      hours: settingsRow,
      now,
      columns,
      abbreviations: board.abbreviations,
      documents,
      programs,
      specialties,
      sharedOffices: shared,
      deskRooms,
      deskFunctions,
    });

    // La voz, con el nombre aunque la columna esté apagada (regla 7).
    const callOf = new Map(
      calls.map((t) => [seatOf(t.officeId!, t.professionalId), t]),
    );
    const voiceInputs = new Map<string, VoiceInput>();
    const deskSeats = new Set(slots.flatMap((s) => (s.roomId ? [s.seat] : [])));
    if (voice.enabled)
      for (const slot of slots) {
        const call = slot.ticketId ? callOf.get(slot.seat) : undefined;
        if (!call) continue;
        const doctor = slot.professionalId;
        const sayName = deskSeats.has(slot.seat) || voiceSays(voice, 'patient');
        voiceInputs.set(slot.seat, {
          ...slot,
          serviceName: serviceNames.get(slot.serviceId) ?? slot.serviceName,
          // SPEC-39: una ventanilla se dice por su nombre.
          placeByName: shared.has(slot.officeId),
          namedOnScreen: named.has(slot.officeId),
          hasFunctions: deskFunctions.has(slot.officeId),
          patientName: sayName ? call.patientName : null,
          patientFirstName: call.patientFirstName,
          program: doctor ? onlyOne(programs.get(doctor)) : null,
          specialty: doctor ? onlyOne(specialties.get(doctor)) : null,
        });
      }

    return {
      places: {
        offices: inUse,
        shared,
        deskRooms,
        deskFunctions,
        doctors: new Map(
          doctors.map(({ professional: p }) => [
            p.id,
            { name: p.name, officeId: p.officeId },
          ]),
        ),
      },
      voice,
      voiceInputs,
      named,
      deskSeats,
      today,
      timeZone,
      serviceNames,
      programs,
      specialties,
      photo: {
        slots,
        settings: {
          columns: activeColumns(columns),
          background: board.background,
          backgroundKind: board.backgroundKind,
          soundEnabled: settingsRow.soundEnabled,
          volume: settingsRow.volume,
          footerMessage: settingsRow.footerMessage,
        },
      },
    };
  }

  /** Los programas VIGENTES de cada médico (SPEC-06: activos y de su servicio). */
  private async programsOf(businessId: string) {
    const rows = await this.manager.find(ProfessionalProgram, {
      where: { professional: { businessId } },
      relations: { professional: true, program: true },
    });
    return this.currentByDoctor(
      rows.map((r) => ({ doctor: r.professional, item: r.program })),
    );
  }

  private async specialtiesOf(businessId: string) {
    const rows = await this.manager.find(ProfessionalSpecialty, {
      where: { professional: { businessId } },
      relations: { professional: true, specialty: true },
    });
    return this.currentByDoctor(
      rows.map((r) => ({ doctor: r.professional, item: r.specialty })),
    );
  }

  private currentByDoctor(
    rows: Array<{
      doctor?: { id: string; serviceId: string };
      item?: { name: string; isActive: boolean; serviceId: string };
    }>,
  ): Map<string, string[]> {
    const result = new Map<string, string[]>();
    for (const { doctor, item } of rows) {
      if (!doctor || !item || currentFor(doctor.serviceId, [item]).length === 0)
        continue;
      result.set(doctor.id, [...(result.get(doctor.id) ?? []), item.name]);
    }
    return result;
  }
}
