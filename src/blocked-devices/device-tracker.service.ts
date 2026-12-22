import { Injectable, Logger } from '@nestjs/common';
import {
  PinBrake,
  SCREEN_FAILS_PER_BUSINESS,
} from '../doctor-access/helpers/pin-brake';
import { EVENTS } from '../security/interfaces/security-events';
import { SecretsService } from '../security/secrets.service';
import { SecurityEventsService } from '../security/security-events.service';
import {
  type AttemptRow,
  BlockHistory,
  type HistoryRow,
  PinAttempts,
} from './helpers/block-history';
import {
  type DeviceBlock,
  DeviceBlocks,
  DeviceNames,
  PinHints,
  TrustedIps,
} from './helpers/device-blocks';
import {
  browserCode,
  browserCodeInput,
  deviceName,
  type Gate,
  networkOf,
  type Trace,
} from './helpers/device-trace';

/** Un PIN equivocado, con lo que identifica al equipo. Nunca el PIN. */
export interface PinFailure {
  businessId: string | null;
  gate: Gate;
  device: string | null;
  ip: string | null;
  agent: string | null;
  /** El único médico con un PIN parecido a este intento, si hay uno. */
  similarTo: string | null;
  /** Con este fallo el equipo quedó bloqueado hasta aquí (ms), o null. */
  blockedUntil: number | null;
}

export interface PinSuccess {
  businessId: string;
  gate: Gate;
  device: string | null;
  ip: string | null;
  name: string;
}

export interface Unlocker {
  userId: string;
  userName: string | null;
  username: string | null;
  ip: string | null;
}

/**
 * Lo que se sabe de los equipos que intentan entrar con PIN (SPEC-17): el
 * freno de SPEC-14, los bloqueos visibles, su historial, los intentos por
 * equipo, las pistas y las IP de confianza. Todo en memoria (D1).
 *
 * Global: la entrada con PIN, el login del personal y el panel lo usan.
 */
@Injectable()
export class DeviceTrackerService {
  private readonly logger = new Logger('Seguridad');
  /** El freno de la entrada con PIN de los médicos (SPEC-14). */
  readonly doctorBrake = new PinBrake();
  /** El del PIN de los televisores (SPEC-20): 20 fallos por negocio. */
  readonly screenBrake = new PinBrake(Date.now, {
    failsPerBusiness: SCREEN_FAILS_PER_BUSINESS,
  });
  private readonly blocks = new DeviceBlocks();
  private readonly names = new DeviceNames();
  private readonly hints = new PinHints();
  private readonly trusted = new TrustedIps();
  private readonly history = new BlockHistory();
  private readonly attempts = new PinAttempts();

  constructor(
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** Un acceso bueno (login del personal o PIN correcto) desde esa IP. */
  trustIp(businessId: string | null, ip: string | null) {
    if (businessId) this.trusted.note(businessId, ip, Date.now());
  }

  /** SPEC-37: el negocio de la red de donde vino un intento, si es uno solo. */
  businessOfIp(ip: string | null): string | null {
    return this.trusted.onlyBusinessOf(ip, Date.now());
  }

  /**
   * Cuenta un PIN equivocado. Sin negocio o sin equipo no hay qué mostrar
   * (regla 2 y 3): solo el freno y el log.
   */
  async failed(failure: PinFailure) {
    const { businessId, gate, device } = failure;
    if (!businessId || !device) return;
    const now = Date.now();
    const key = `${gate}:${device}`;
    if (failure.similarTo) this.hints.note(key, failure.similarTo);
    const trace = this.traceOf(businessId, gate, device, failure);
    const identification = this.names.of(key);
    this.attempts.fail(
      {
        businessId,
        gate,
        trace,
        ip: failure.ip,
        looksLike: this.hints.best(key),
        identification,
      },
      now,
    );
    if (failure.blockedUntil === null) return;

    const looksLike = this.hints.best(key);
    // Cada bloqueo junta sus propios parecidos: el siguiente empieza de cero.
    this.hints.forget(key);
    const block = this.blocks.block(
      {
        businessId,
        gate,
        deviceKey: device,
        ip: failure.ip,
        from: now,
        until: failure.blockedUntil,
        identification,
        looksLike,
        trace,
      },
      now,
    );
    if (block) await this.announceBlock(block);
  }

  /** Un PIN correcto: quién entró en ese equipo, y la IP como de confianza. */
  succeeded(success: PinSuccess) {
    const now = Date.now();
    this.trusted.note(success.businessId, success.ip, now);
    if (!success.device) return;
    const key = `${success.gate}:${success.device}`;
    this.names.remember(key, success.name);
    this.hints.forget(key);
    const entry = {
      businessId: success.businessId,
      gate: success.gate,
      code: this.codeOf(success.gate, success.device),
      name: success.name,
    };
    this.history.entered(entry, now);
    this.attempts.entered(entry, now);
  }

  active(businessId: string): DeviceBlock[] {
    return this.blocks.active(businessId, Date.now());
  }

  recent(
    businessId: string,
    hours: number,
    limit: number,
  ): { history: HistoryRow[]; attempts: AttemptRow[] } {
    const now = Date.now();
    const window = { businessId, from: now - hours * 60 * 60 * 1000, limit };
    return {
      history: this.history.list(window),
      attempts: this.attempts.list(window, now),
    };
  }

  /** Levanta el bloqueo; false si no existe, venció o es de otro negocio. */
  async unlock(
    businessId: string,
    id: string,
    who: Unlocker,
  ): Promise<boolean> {
    const done = this.blocks.unlock(id, businessId, Date.now());
    if (!done) return false;
    if (done.already) return true;
    if (done.block.gate === 'doctor') this.doctorBrake.release(done.deviceKey);
    if (done.block.gate === 'screen') this.screenBrake.release(done.deviceKey);
    const note = {
      by: who.userName ?? who.username ?? who.userId,
      at: Date.now(),
    };
    this.history.unlocked(done.block.id, note);
    this.attempts.unlocked(done.block, note);
    await this.securityEvents.record({
      businessId,
      type: EVENTS.PIN_EQUIPO_DESBLOQUEADO,
      success: true,
      userId: who.userId,
      userName: who.userName,
      identifier: who.username,
      ip: who.ip,
      detail: {
        bloqueoId: done.block.id,
        puerta: done.block.gate,
        equipo: done.block.identification,
        codigo: done.block.trace.code,
      },
    });
    return true;
  }

  private codeOf(gate: Gate, device: string) {
    return browserCode(
      this.secrets.fingerprint(browserCodeInput(gate, device)),
    );
  }

  private traceOf(
    businessId: string,
    gate: Gate,
    device: string,
    { ip, agent }: Pick<PinFailure, 'ip' | 'agent'>,
  ): Trace {
    const now = Date.now();
    return {
      device: deviceName(agent),
      code: this.codeOf(gate, device),
      ...networkOf(ip, (candidate) =>
        this.trusted.has(businessId, candidate, now),
      ),
    };
  }

  private async announceBlock(block: DeviceBlock) {
    this.history.add(block);
    this.attempts.blocked(block);
    const minutes = Math.round((block.until - block.from) / 60_000);
    this.logger.warn(
      `Equipo bloqueado en la entrada con PIN de ${block.gate === 'screen' ? 'televisores' : 'médicos'} durante ${minutes} min por PIN equivocados seguidos. El administrador puede desbloquearlo desde el panel.`,
    );
    await this.securityEvents.record({
      businessId: block.businessId,
      type: EVENTS.PIN_EQUIPO_BLOQUEADO,
      success: false,
      identifier: block.identification,
      ip: block.ip,
      // Rastro y pista quedan en el log para reconocer al equipo aunque un
      // reinicio vacíe el historial. Nunca el PIN ni el `X-Device-Id`.
      detail: {
        bloqueoId: block.id,
        puerta: block.gate,
        minutos: minutes,
        hasta: new Date(block.until).toISOString(),
        ...block.trace,
        parecidoA: block.looksLike,
      },
    });
  }
}
