import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, IsNull, Not } from 'typeorm';
import { AppointmentsService } from '../appointments/appointments.service';
import { todayIn } from '../appointments/helpers/local-time';
import { activeColumns } from '../board/helpers/board-columns';
import { Business } from '../businesses/entities/business.entity';
import { ProfessionalProgram } from '../professionals/entities/professional-program.entity';
import { ProfessionalSpecialty } from '../professionals/entities/professional-specialty.entity';
import type { RealtimeEvent } from '../realtime/interfaces/realtime-event';
import { RealtimeService } from '../realtime/realtime.service';
import { Screen } from '../screens/entities/screen.entity';
import { Service } from '../services/entities/service.entity';
import { boardSettingsOf, SettingsService } from '../settings/settings.service';
import { ScreenGroup } from './entities/screen-group.entity';
import { coverageOf } from './helpers/coverage-rows';
import {
  currentByDoctor,
  currentIds,
  onlyOneName,
} from './helpers/current-items';
import { prepareCoverage } from './helpers/coverage';
import {
  type GroupFilter,
  NO_GROUPS,
  serviceLabels,
} from './helpers/group-filter';
import { type Presentation, storedPresentation } from './helpers/presentation';

/** Avisos que NO cambian lo que filtra un grupo: no tiran la caché. */
const KEEPS_FILTER: ReadonlySet<RealtimeEvent['type']> = new Set([
  'ticket.called',
  'office.freed',
  'queue.changed',
  'voice.test',
]);

interface Entry {
  good: GroupFilter | null;
  /** La carga vigente; una que termine tras invalidar no se guarda. */
  loading: Promise<GroupFilter> | null;
  version: number;
  valid: boolean;
}

/**
 * LA CACHÉ DEL FILTRO DE GRUPOS DE TV (SPEC-21, regla 21; monolito:
 * `cache-del-hospital.ts`, `carga-del-filtro.ts`). Por negocio, en memoria.
 *
 * Se tira con los avisos del canal que cambian lo filtrado (catálogo, ficha,
 * consultorio del día, grupos, televisores, medianoche), NO con cada llamado.
 * Sin ninguna carga buena y con la base fallando, no filtra: mejor mostrar de
 * más que callar un llamado.
 */
@Injectable()
export class ScreenGroupFilterService implements OnModuleDestroy {
  private readonly logger = new Logger(ScreenGroupFilterService.name);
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
  async fresh(businessId: string): Promise<GroupFilter> {
    const entry = this.entryOf(businessId);
    if (entry.valid && entry.good) return entry.good;
    try {
      return await this.reload(businessId, entry);
    } catch (error) {
      this.logger.error(
        'No se pudo leer el filtro de los grupos de TV; se usa el anterior.',
        error instanceof Error ? error.stack : String(error),
      );
      return entry.good ?? NO_GROUPS;
    }
  }

  /** Para cada aviso del canal: la última buena, sin esperar a la base. */
  current(businessId: string): GroupFilter {
    const entry = this.entryOf(businessId);
    if (!entry.valid) void this.fresh(businessId);
    return entry.good ?? NO_GROUPS;
  }

  private entryOf(businessId: string): Entry {
    let entry = this.entries.get(businessId);
    if (!entry) {
      entry = { good: null, loading: null, version: 0, valid: false };
      this.entries.set(businessId, entry);
    }
    return entry;
  }

  private reload(businessId: string, entry: Entry): Promise<GroupFilter> {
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

  /** Sin ningún televisor en un grupo no lee nada más. */
  private async load(businessId: string): Promise<GroupFilter> {
    const m = this.manager;
    const screens = await m.find(Screen, {
      where: { businessId, revokedAt: IsNull(), groupId: Not(IsNull()) },
      select: { id: true, groupId: true },
    });
    if (screens.length === 0) return NO_GROUPS;

    const { timeZone } = await m.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    const [groups, doctors, programs, specialties, settingsRow, services] =
      await Promise.all([
        m.find(ScreenGroup, {
          where: { businessId },
          relations: {
            services: true,
            programs: { program: true },
            specialties: { specialty: true },
          },
        }),
        this.appointments.doctorsOfDay(businessId, todayIn(timeZone)),
        m.find(ProfessionalProgram, {
          where: { professional: { businessId } },
          relations: { professional: true, program: true },
        }),
        m.find(ProfessionalSpecialty, {
          where: { professional: { businessId } },
          relations: { professional: true, specialty: true },
        }),
        this.settings.ofBusiness(businessId),
        m.find(Service, {
          where: { businessId },
          select: { id: true, name: true },
        }),
      ]);

    const presentation = new Map<string, Presentation>();
    for (const g of groups) {
      const p = storedPresentation(g.presentation);
      if (p) presentation.set(g.id, p);
    }
    const doctorsByOffice = new Map<string, string[]>();
    for (const { professional: p, attends } of doctors)
      if (attends && p.isActive && p.officeId)
        doctorsByOffice.set(p.officeId, [
          ...(doctorsByOffice.get(p.officeId) ?? []),
          p.id,
        ]);
    const currentPrograms = currentByDoctor(
      programs.map((r) => ({ doctor: r.professional, item: r.program })),
    );
    const currentSpecialties = currentByDoctor(
      specialties.map((r) => ({ doctor: r.professional, item: r.specialty })),
    );
    const current = currentIds(currentPrograms, currentSpecialties);
    const board = boardSettingsOf(settingsRow);

    return {
      groupOfScreen: new Map(screens.map((s) => [s.id, s.groupId!])),
      coverage: new Map(
        groups.map((g) => [g.id, prepareCoverage(coverageOf(g))]),
      ),
      presentation,
      current,
      doctorsByOffice,
      labels: {
        service: serviceLabels(services, board.abbreviations),
        program: onlyOneName(currentPrograms),
        specialty: onlyOneName(currentSpecialties),
      },
      columns: activeColumns(board.columns),
    };
  }
}
