import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Not } from 'typeorm';
import { AppointmentsService } from '../appointments/appointments.service';
import { todayIn } from '../appointments/helpers/local-time';
import { activeColumns } from '../board/helpers/board-columns';
import { Business } from '../businesses/entities/business.entity';
import { ProfessionalProgram } from '../professionals/entities/professional-program.entity';
import { ProfessionalSpecialty } from '../professionals/entities/professional-specialty.entity';
import type { RealtimeEvent } from '../realtime/interfaces/realtime-event';
import { RealtimeService } from '../realtime/realtime.service';
import { Screen } from '../screens/entities/screen.entity';
import { isAdsOnly, layoutOf } from '../screens/helpers/screen-display';
import { Service } from '../services/entities/service.entity';
import { boardSettingsOf, SettingsService } from '../settings/settings.service';
import { Office } from '../offices/entities/office.entity';
import { ScreenOffice } from '../screens/entities/screen-office.entity';
import { ScreenShow } from '../screens/interfaces/screen-show';
import { currentByDoctor, onlyOneName } from './helpers/current-items';
import { officesByScreen, type ScreenChoice } from './helpers/coverage';
import {
  NO_FILTER,
  type ScreenFilter,
  serviceLabels,
} from './helpers/screen-filter';
import { type Presentation, storedPresentation } from './helpers/presentation';

/** Avisos que NO cambian lo que filtra un televisor: no tiran la caché. */
const KEEPS_FILTER: ReadonlySet<RealtimeEvent['type']> = new Set([
  'ticket.called',
  'office.freed',
  'queue.changed',
  'voice.test',
  'admissions.changed',
  'connector.changed',
]);

interface Entry {
  good: ScreenFilter | null;
  /** La carga vigente; una que termine tras invalidar no se guarda. */
  loading: Promise<ScreenFilter> | null;
  version: number;
  valid: boolean;
}

/**
 * LA CACHÉ DEL FILTRO DE LOS TELEVISORES (SPEC-30, regla 16; SPEC-21, regla
 * 21). Por negocio, en memoria.
 *
 * Se tira con los avisos del canal que cambian lo filtrado (catálogo, ficha,
 * consultorio del día, televisores, medianoche), NO con cada llamado.
 * Sin ninguna carga buena y con la base fallando, no filtra: mejor mostrar de
 * más que callar un llamado.
 */
@Injectable()
export class ScreenFilterService implements OnModuleDestroy {
  private readonly logger = new Logger(ScreenFilterService.name);
  private readonly entries = new Map<string, Entry>();
  private readonly stopListening: () => void;

  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly appointments: AppointmentsService,
    private readonly settings: SettingsService,
    realtime: RealtimeService,
  ) {
    this.stopListening = realtime.onPublish((businessId, events) => {
      if (events.some((e) => !KEEPS_FILTER.has(e.type)))
        this.invalidate(businessId);
    });
  }

  onModuleDestroy() {
    this.stopListening();
  }

  invalidate(businessId: string): void {
    const entry = this.entries.get(businessId);
    if (!entry) return;
    entry.valid = false;
    entry.version += 1;
    entry.loading = null;
  }

  /** Para la foto y al abrir el canal: espera la carga si hace falta. */
  async fresh(businessId: string): Promise<ScreenFilter> {
    const entry = this.entryOf(businessId);
    if (entry.valid && entry.good) return entry.good;
    try {
      return await this.reload(businessId, entry);
    } catch (error) {
      this.logger.error(
        'No se pudo leer el filtro de los televisores; se usa el anterior.',
        error instanceof Error ? error.stack : String(error),
      );
      return entry.good ?? NO_FILTER;
    }
  }

  /** Para cada aviso del canal: la última buena, sin esperar a la base. */
  current(businessId: string): ScreenFilter {
    const entry = this.entryOf(businessId);
    if (!entry.valid) void this.fresh(businessId);
    return entry.good ?? NO_FILTER;
  }

  private entryOf(businessId: string): Entry {
    let entry = this.entries.get(businessId);
    if (!entry) {
      entry = { good: null, loading: null, version: 0, valid: false };
      this.entries.set(businessId, entry);
    }
    return entry;
  }

  private reload(businessId: string, entry: Entry): Promise<ScreenFilter> {
    if (entry.loading) return entry.loading;
    const version = entry.version;
    const loading = this.load(businessId)
      .then((filter) => {
        // Si se invalidó mientras cargaba, quien espere recibe la nueva.
        if (entry.version !== version) return this.fresh(businessId);
        entry.good = filter;
        entry.valid = true;
        return filter;
      })
      .finally(() => {
        if (entry.loading === loading) entry.loading = null;
      });
    entry.loading = loading;
    return loading;
  }

  /** Sin ningún televisor que filtre ni tenga su columna Servicio, no lee más. */
  private async load(businessId: string): Promise<ScreenFilter> {
    const m = this.manager;
    const all = await m.find(Screen, {
      where: { businessId },
      select: {
        id: true,
        show: true,
        showAdmissions: true,
        presentation: true,
        layout: true,
        roomId: true,
      },
    });
    const screenRoom = new Map(
      all.map((s) => [s.id, s.showAdmissions ? (s.roomId ?? null) : null]),
    );
    const adsOnly = new Set(
      all.filter((s) => isAdsOnly(layoutOf(s.layout))).map((s) => s.id),
    );
    const presentation = new Map<string, Presentation>();
    for (const s of all) {
      const p = storedPresentation(s.presentation);
      if (p) presentation.set(s.id, p);
    }
    const filtered = all.filter((s) => s.show !== ScreenShow.ALL);
    if (filtered.length === 0 && presentation.size === 0)
      return { ...NO_FILTER, adsOnly, screenRoom };

    const [choices, programs, specialties, settingsRow, services] =
      await Promise.all([
        filtered.length
          ? this.choices(businessId, filtered)
          : { screens: [], officesByRoom: new Map<string, string[]>() },
        presentation.size
          ? m.find(ProfessionalProgram, {
              where: { professional: { businessId } },
              relations: { professional: true, program: true },
            })
          : ([] as ProfessionalProgram[]),
        presentation.size
          ? m.find(ProfessionalSpecialty, {
              where: { professional: { businessId } },
              relations: { professional: true, specialty: true },
            })
          : ([] as ProfessionalSpecialty[]),
        this.settings.ofBusiness(businessId),
        m.find(Service, {
          where: { businessId },
          select: { id: true, name: true },
        }),
      ]);
    const board = boardSettingsOf(settingsRow);
    return {
      offices: officesByScreen(choices.screens, choices.officesByRoom),
      presentation,
      labels: {
        service: serviceLabels(services, board.abbreviations),
        program: onlyOneName(
          currentByDoctor(
            programs.map((r) => ({ doctor: r.professional, item: r.program })),
          ),
        ),
        specialty: onlyOneName(
          currentByDoctor(
            specialties.map((r) => ({
              doctor: r.professional,
              item: r.specialty,
            })),
          ),
        ),
      },
      columns: activeColumns(board.columns),
      adsOnly,
      screenRoom,
    };
  }

  /**
   * Lo que eligió cada televisor y los consultorios de cada sala (SPEC-38).
   * También para el aviso del panel.
   */
  async choices(
    businessId: string,
    screens: ReadonlyArray<Pick<Screen, 'id' | 'show' | 'roomId'>>,
  ): Promise<{
    screens: ScreenChoice[];
    officesByRoom: Map<string, string[]>;
  }> {
    const chosen = screens.filter((s) => s.show === ScreenShow.OFFICES);
    const [inRooms, rows] = await Promise.all([
      this.manager.find(Office, {
        where: { businessId, roomId: Not(IsNull()) },
        select: { id: true, roomId: true },
      }),
      chosen.length
        ? this.manager.find(ScreenOffice, {
            where: { screenId: In(chosen.map((s) => s.id)) },
          })
        : ([] as ScreenOffice[]),
    ]);
    const officesByRoom = new Map<string, string[]>();
    for (const o of inRooms)
      officesByRoom.set(o.roomId!, [
        ...(officesByRoom.get(o.roomId!) ?? []),
        o.id,
      ]);
    const byScreen = new Map<string, string[]>();
    for (const r of rows)
      byScreen.set(r.screenId, [
        ...(byScreen.get(r.screenId) ?? []),
        r.officeId,
      ]);
    return {
      screens: screens.map((s) => ({
        id: s.id,
        show: s.show,
        roomId: s.roomId,
        officeIds: byScreen.get(s.id) ?? [],
      })),
      officesByRoom,
    };
  }

  /** Consultorio → el médico que hoy atiende en él (pista del panel). */
  async doctorsToday(businessId: string): Promise<Map<string, string>> {
    const { timeZone } = await this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    const doctors = await this.appointments.doctorsOfDay(
      businessId,
      todayIn(timeZone),
    );
    const out = new Map<string, string>();
    for (const { professional: p, attends } of doctors)
      if (attends && p.isActive && p.officeId && !out.has(p.officeId))
        out.set(p.officeId, p.name);
    return out;
  }
}
