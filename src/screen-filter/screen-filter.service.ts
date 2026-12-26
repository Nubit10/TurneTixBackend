import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, IsNull, Not } from 'typeorm';
import { Office } from '../offices/entities/office.entity';
import type { RealtimeEvent } from '../realtime/interfaces/realtime-event';
import { RealtimeService } from '../realtime/realtime.service';
import { Screen } from '../screens/entities/screen.entity';
import { isAdsOnly, layoutOf } from '../screens/helpers/screen-display';
import { ScreenRoom } from '../screens/entities/screen-room.entity';
import { officesByScreen } from './helpers/coverage';
import { NO_FILTER, type ScreenFilter } from './helpers/screen-filter';

/** Avisos que NO cambian lo que filtra un televisor: no tiran la caché. */
const KEEPS_FILTER: ReadonlySet<RealtimeEvent['type']> = new Set([
  'ticket.called',
  'office.freed',
  'queue.changed',
  'voice.test',
  'admissions.changed',
  'connector.changed',
  'support.changed',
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

  /** Sin ningún televisor, no lee más. */
  private async load(businessId: string): Promise<ScreenFilter> {
    const m = this.manager;
    const all = await m.find(Screen, {
      where: { businessId },
      select: {
        id: true,
        layout: true,
      },
    });
    if (all.length === 0) return NO_FILTER;
    const adsOnly = new Set(
      all.filter((s) => isAdsOnly(layoutOf(s.layout))).map((s) => s.id),
    );
    const [shown, offices] = await Promise.all([
      m.find(ScreenRoom, { where: { screen: { businessId } } }),
      m.find(Office, {
        where: { businessId, roomId: Not(IsNull()) },
        select: { id: true, roomId: true },
      }),
    ]);
    return {
      offices: officesByScreen(
        all.map((s) => s.id),
        shown,
        offices,
      ),
      adsOnly,
    };
  }
}
