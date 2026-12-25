import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  MessageEvent,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectEntityManager } from '@nestjs/typeorm';
import type { Response } from 'express';
import { Observable } from 'rxjs';
import { EntityManager } from 'typeorm';
import { Business } from '../businesses/entities/business.entity';
import { Professional } from '../professionals/entities/professional.entity';
import { In } from 'typeorm';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import {
  Capacity,
  DEFAULT_MAX_CONNECTIONS,
  DEFAULT_MAX_PER_ORIGIN,
  limitFrom,
} from './helpers/capacity';
import { RealtimeHub } from './helpers/hub';
import { LiveSignals, type SignalListener } from './helpers/live-signals';
import {
  CLIENT_RETRY_MS,
  HEARTBEAT_MS,
  msToNextMidnight,
  recycleMs,
  REVALIDATE_SESSION_MS,
} from './helpers/timing';
import {
  type ControlMessage,
  HEARTBEAT,
  type LiveMessage,
  type LiveSignal,
  PLATFORM_CHANNEL,
  type RealtimeEvent,
  SCREEN_UNLINKED,
  SESSION_CLOSED,
  SUPPORT_PERSON,
} from './interfaces/realtime-event';

export const CHANNEL_FULL =
  'La pantalla no se puede conectar en este momento porque el servidor ya atiende todas las conexiones en vivo que admite. Se reintentará sola en unos segundos.';
const RETRY_AFTER_SECONDS = 15;
const MAX_MARK = 64;
/** Conexiones a la vez por APARATO: la tercera echa a la más vieja (SPEC-20, SPEC-38). */
export const CONNECTIONS_PER_DEVICE = 2;

/** Cierra la conexión desde fuera, despidiéndose con un último mensaje. */
export type CloseChannel = (farewell?: ControlMessage) => void;

export interface OpenChannel {
  businessId: string;
  ip: string | null;
  /** `Last-Event-ID` o `?since=`. */
  mark: string | null;
  response: Response;
  /** Para quien necesita cerrarla desde fuera; devuelve cómo soltarse. */
  onOpen?: (close: CloseChannel) => () => void;
  /**
   * Lo que recibe ESTA conexión de cada aviso (también de los perdidos), o
   * null para saltárselo: el televisor de un grupo (SPEC-21). Si lanza, el
   * aviso pasa tal cual: mejor de más que callar un llamado.
   */
  adapt?: (event: RealtimeEvent) => RealtimeEvent | null;
  /** De quién es y qué señales oye (SPEC-59). Sin esto, ninguna: el televisor. */
  signals?: Omit<SignalListener, 'send'>;
}

/** Una fila (servicio + médico) que cambió. */
/** Quien quiere saber qué publicó un negocio, ANTES que las pantallas. */
export type PublishListener = (
  businessId: string,
  events: readonly RealtimeEvent[],
) => void;

export interface QueueRef {
  serviceId: string;
  professionalId: string | null;
}

/**
 * El canal en vivo (SPEC-18). Global: cualquier módulo publica con
 * `publish(businessId, evento)`, que NUNCA lanza (regla 1). Un solo proceso.
 */
@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private readonly logger = new Logger('TiempoReal');
  private readonly hub = new RealtimeHub((error) =>
    this.logger.warn(
      `Una conexión falló al recibir un aviso: ${error instanceof Error ? error.message : String(error)}`,
    ),
  );
  private readonly signals = new LiveSignals((person, online) =>
    this.announcePresence(person, online),
  );
  private readonly capacity: Capacity;
  private readonly trustProxy: boolean;
  private readonly doctorChannels = new Map<string, Set<CloseChannel>>();
  private readonly midnightTimers = new Map<string, NodeJS.Timeout>();
  /** Las conexiones de cada aparato (SPEC-38), de la más vieja a la más nueva. */
  private readonly deviceChannels = new Map<
    string,
    { screenId: string; closes: CloseChannel[] }
  >();
  /** Quien quiere saber que un negocio cambió (la caché de la cartelera). */
  private readonly publishListeners = new Set<PublishListener>();
  /** Solo para la verificación: un reciclado corto (`REALTIME_RECYCLE_MS`). */
  private readonly fixedRecycleMs: number | null;

  constructor(
    config: ConfigService,
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly securityEvents: SecurityEventsService,
  ) {
    this.capacity = new Capacity(
      limitFrom(
        config.get('REALTIME_MAX_CONNECTIONS'),
        DEFAULT_MAX_CONNECTIONS,
      ),
      limitFrom(
        config.get('REALTIME_MAX_CONNECTIONS_PER_IP'),
        DEFAULT_MAX_PER_ORIGIN,
      ),
    );
    this.trustProxy = config.get<string>('TRUST_PROXY') === '1';
    const recycle = Number(config.get('REALTIME_RECYCLE_MS'));
    this.fixedRecycleMs =
      Number.isInteger(recycle) && recycle > 0 ? recycle : null;
  }

  onModuleDestroy() {
    for (const timer of this.midnightTimers.values()) clearTimeout(timer);
    this.signals.stop();
  }

  // --- Publicar ---

  /**
   * Se entera ANTES que las pantallas de que el negocio cambió: lo que publica
   * el canal es justo lo que cambia la foto de la cartelera (SPEC-19).
   */
  onPublish(listener: PublishListener): () => void {
    this.publishListeners.add(listener);
    return () => this.publishListeners.delete(listener);
  }

  /** Después de confirmar la acción. Si falla, al log: la acción ya quedó. */
  publish(businessId: string, ...events: RealtimeEvent[]): void {
    if (events.length === 0) return;
    for (const listener of this.publishListeners) {
      try {
        listener(businessId, events);
      } catch (error) {
        this.logger.error(
          'Un oyente del canal falló.',
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    for (const event of events) {
      try {
        this.hub.publish(businessId, event);
      } catch (error) {
        this.logger.error(
          `El cambio quedó guardado, pero no se pudo avisar a las pantallas (${event.type}).`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  // --- Señales: lo de ahora, que no se guarda (SPEC-59) ---

  signal(channel: string, signal: LiveSignal): void {
    this.signals.send(channel, signal);
  }

  isOnline(person: string): boolean {
    return this.signals.isOnline(person);
  }

  /** El dueño, a todos los negocios; los demás, solo a él. */
  private announcePresence(person: string, online: boolean) {
    const signal = { type: 'support.presence', person, online } as const;
    const channels =
      person === SUPPORT_PERSON ? this.signals.listening() : [PLATFORM_CHANNEL];
    for (const channel of channels) this.signal(channel, signal);
  }

  /** Un `queue.changed` por fila distinta, no por cita. */
  queuesChanged(businessId: string, refs: readonly QueueRef[]): void {
    const seen = new Map<string, QueueRef>();
    for (const r of refs)
      seen.set(`${r.serviceId}|${r.professionalId ?? ''}`, r);
    this.publish(
      businessId,
      ...[...seen.values()].map((r): RealtimeEvent => ({
        type: 'queue.changed',
        serviceId: r.serviceId,
        professionalId: r.professionalId,
      })),
    );
  }

  /** Para las rutas que no deben fallar por un aviso: arma y publica sin lanzar. */
  async publishSafely(
    businessId: string,
    build: () => Promise<RealtimeEvent[]> | RealtimeEvent[],
  ): Promise<void> {
    try {
      this.publish(businessId, ...(await build()));
    } catch (error) {
      this.logger.error(
        'El cambio quedó guardado, pero no se pudo armar el aviso para las pantallas.',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /**
   * Médicos que cambiaron de consultorio (temporal o definitivo): sus filas
   * y la cartelera; el definitivo también cambia el catálogo.
   */
  professionalsMoved(
    businessId: string,
    professionalIds: readonly string[],
    definitive: boolean,
  ): Promise<void> {
    return this.publishSafely(businessId, async () => {
      const moved = professionalIds.length
        ? await this.manager.find(Professional, {
            where: { businessId, id: In([...new Set(professionalIds)]) },
            select: { id: true, serviceId: true },
          })
        : [];
      return [
        ...moved.map((p): RealtimeEvent => ({
          type: 'queue.changed',
          serviceId: p.serviceId,
          professionalId: p.id,
        })),
        { type: 'board.changed' },
        ...(definitive ? [{ type: 'settings.changed' } as const] : []),
      ];
    });
  }

  // --- El canal del médico ---

  /** Cierra en el acto los canales abiertos de ese médico (regla 11). */
  closeDoctorChannels(professionalId: string): void {
    for (const close of [...(this.doctorChannels.get(professionalId) ?? [])])
      close(SESSION_CLOSED);
  }

  /** Registra el canal del médico y lo revalida cada minuto. */
  watchDoctor(
    professionalId: string,
    stillValid: () => Promise<boolean>,
  ): (close: CloseChannel) => () => void {
    return (close) => {
      const set = this.doctorChannels.get(professionalId) ?? new Set();
      set.add(close);
      this.doctorChannels.set(professionalId, set);
      const timer = setInterval(() => {
        // Un error al revalidar (base caída) NO corta la sala.
        void stillValid()
          .catch(() => true)
          .then((valid) => {
            if (!valid) close(SESSION_CLOSED);
          });
      }, REVALIDATE_SESSION_MS);
      timer.unref?.();
      return () => {
        clearInterval(timer);
        set.delete(close);
        if (set.size === 0) this.doctorChannels.delete(professionalId);
      };
    };
  }

  // --- El canal del televisor (SPEC-20; por aparato desde SPEC-38) ---

  /**
   * Anota la conexión del aparato; pasado el tope cierra la más vieja de ESE
   * aparato (tras un corte de internet suele quedar una fantasma medio abierta).
   */
  watchDevice(
    screenId: string,
    deviceId: string,
  ): (close: CloseChannel) => () => void {
    return (close) => {
      const closes = [
        ...(this.deviceChannels.get(deviceId)?.closes ?? []),
        close,
      ];
      this.deviceChannels.set(deviceId, { screenId, closes });
      // Se cierran fuera de la lista: al cerrarse, cada una se borra sola.
      for (const extra of closes.slice(
        0,
        Math.max(0, closes.length - CONNECTIONS_PER_DEVICE),
      ))
        extra();
      return () => {
        const entry = this.deviceChannels.get(deviceId);
        const rest = (entry?.closes ?? []).filter((c) => c !== close);
        if (entry && rest.length)
          this.deviceChannels.set(deviceId, { ...entry, closes: rest });
        else this.deviceChannels.delete(deviceId);
      };
    };
  }

  /** Desvincularon ese aparato: sus conexiones se cortan con `screen.unlinked`. */
  closeDeviceChannels(deviceId: string): void {
    for (const close of [...(this.deviceChannels.get(deviceId)?.closes ?? [])])
      close(SCREEN_UNLINKED);
  }

  /** Todos los aparatos del televisor (desvincular todos, borrarlo). */
  closeScreenChannels(screenId: string): void {
    for (const [deviceId, entry] of [...this.deviceChannels])
      if (entry.screenId === screenId) this.closeDeviceChannels(deviceId);
  }

  /** Los aparatos con el canal abierto ahora mismo en este servidor. */
  connectedDevices(): ReadonlySet<string> {
    return new Set(this.deviceChannels.keys());
  }

  // --- Abrir un canal ---

  /** El stream de esta petición ya autorizada, o 503 si el aforo está lleno. */
  async open(input: OpenChannel): Promise<Observable<MessageEvent>> {
    const admission = this.capacity.take(this.trustProxy ? input.ip : null);
    if (!admission.admitted) {
      if (this.capacity.shouldLogRejection())
        await this.securityEvents.record({
          businessId:
            input.businessId === PLATFORM_CHANNEL ? null : input.businessId,
          type: EVENTS.CANAL_EN_VIVO_RECHAZADO,
          success: false,
          ip: input.ip,
          detail: { motivo: admission.reason },
        });
      input.response.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
      throw new HttpException(CHANNEL_FULL, HttpStatus.SERVICE_UNAVAILABLE);
    }
    await this.watchMidnight(input.businessId);
    const { seat } = admission;
    const mark = input.mark ? input.mark.slice(0, MAX_MARK) : null;

    return new Observable<MessageEvent>((subscriber) => {
      let first = true;
      // Nest numera 1, 2, 3… todo mensaje sin `id`, y el navegador lo
      // devolvería como `Last-Event-ID`: el control lleva la marca hasta
      // donde ya está al día esta conexión.
      let position = '';
      const send = (message: LiveMessage, id?: string) => {
        if (id) position = id;
        const event: MessageEvent = { data: message, id: id ?? position };
        if (first) event.retry = CLIENT_RETRY_MS;
        first = false;
        subscriber.next(event);
      };
      const releases: Array<() => void> = [];
      let closed = false;
      const close: CloseChannel = (farewell) => {
        if (closed) return;
        if (farewell) send(farewell);
        closed = true;
        release();
        subscriber.complete();
      };
      const release = () => {
        for (const r of releases.splice(0)) r();
        seat.release();
      };

      // Reenviar, decir si quedó al día y suscribirse: en el MISMO turno (regla 5).
      const missed = this.hub.since(input.businessId, mark);
      // Sin garantía, relee su estado ahora: queda al día con el último.
      position = missed && mark ? mark : this.hub.latest(input.businessId);
      const deliver = (event: RealtimeEvent, m: string) => {
        const adapted = this.adapted(input.adapt, event);
        if (adapted) send(adapted, m);
        // Saltado: la conexión sigue al día hasta aquí.
        else position = m;
      };
      for (const { event, mark: m } of missed ?? []) deliver(event, m);
      send({ type: 'channel.ready', upToDate: Array.isArray(missed) });
      releases.push(this.hub.subscribe(input.businessId, deliver));
      if (input.signals)
        releases.push(
          this.signals.join(input.businessId, {
            ...input.signals,
            send: (signal) => send(signal),
          }),
        );
      const beat = setInterval(() => send(HEARTBEAT), HEARTBEAT_MS);
      releases.push(() => clearInterval(beat));
      const recycle = setTimeout(
        () => close(),
        this.fixedRecycleMs ?? recycleMs(),
      );
      releases.push(() => clearTimeout(recycle));
      if (input.onOpen) releases.push(input.onOpen(close));

      // El cliente se fue: se suelta todo en el acto.
      return () => {
        closed = true;
        release();
      };
    });
  }

  private adapted(
    adapt: OpenChannel['adapt'],
    event: RealtimeEvent,
  ): RealtimeEvent | null {
    if (!adapt) return event;
    try {
      return adapt(event);
    } catch (error) {
      this.logger.warn(
        `No se pudo filtrar un aviso para un televisor; pasa entero: ${error instanceof Error ? error.message : String(error)}`,
      );
      return event;
    }
  }

  // --- Medianoche ---

  /** Un reloj por negocio con canales abiertos (regla 9). */
  private async watchMidnight(businessId: string) {
    // El canal del dueño no tiene negocio ni zona horaria (SPEC-55).
    if (businessId === PLATFORM_CHANNEL) return;
    if (this.midnightTimers.has(businessId)) return;
    const business = await this.manager.findOne(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    if (!business || this.midnightTimers.has(businessId)) return;
    const schedule = () => {
      const timer = setTimeout(() => {
        this.midnightTimers.delete(businessId);
        this.publish(businessId, { type: 'day.changed' });
        // Sin nadie escuchando, el reloj se arma otra vez al próximo canal.
        if (this.hub.businessesListening().includes(businessId)) schedule();
      }, msToNextMidnight(business.timeZone));
      timer.unref?.();
      this.midnightTimers.set(businessId, timer);
    };
    schedule();
  }
}
