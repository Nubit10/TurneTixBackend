import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { BoardService } from '../board/board.service';
import type {
  CallVoice,
  RealtimeEvent,
} from '../realtime/interfaces/realtime-event';
import { RealtimeService } from '../realtime/realtime.service';
import { BusinessSettings } from '../settings/entities/business-settings.entity';
import { callText, EXAMPLE_SLOT, storedVoice } from '../settings/helpers/voice';
import type { VoiceAudio } from './engine/encoder';
import { VoiceUnavailable } from './engine/process';
import { NO_SERVER_VOICE, VoiceEngineService } from './voice-engine.service';
import { VoiceRegistry } from './voice-registry';

/** `voice.id` de SPEC-22 (`l` + hex) o cualquier id razonable: nunca texto. */
const ID_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;
/** El televisor recibe el llamado por el mismo canal: si pide un instante antes, se espera. */
const WAIT_FOR_CALL_MS = 400;

const CALL_GONE = 'Ese llamado ya no está disponible.';
const BAD_ID = 'Llamado no válido.';

/**
 * El audio de cada llamado (SPEC-23): lo apunta al publicarse, lo entrega por
 * su `id` y prepara el de cada persona en cuanto se registra su llegada
 * (SPEC-53). Nunca tumba un
 * llamado ni una llegada: la voz es aparte.
 */
@Injectable()
export class VoiceAudioService implements OnModuleDestroy {
  private readonly logger = new Logger(VoiceAudioService.name);
  private readonly registry = new VoiceRegistry();
  /** Negocios cuyas filas se están preparando → si cambiaron entre tanto. */
  private readonly warming = new Map<string, boolean>();
  private readonly stopListening: () => void;

  constructor(
    private readonly voice: VoiceEngineService,
    private readonly board: BoardService,
    @InjectEntityManager() private readonly manager: EntityManager,
    realtime: RealtimeService,
  ) {
    // Corre ANTES de que el canal avise a las pantallas (regla 2).
    this.stopListening = realtime.onPublish((businessId, events) =>
      events.forEach((e) => this.react(businessId, e)),
    );
  }

  onModuleDestroy() {
    this.stopListening();
  }

  /** `GET /screens/voice/:id` y `/tickets/board/voice/:id`. */
  async audio(businessId: string, id: string): Promise<VoiceAudio> {
    if (!ID_SHAPE.test(id)) throw new BadRequestException(BAD_ID);
    if (!this.voice.engine.available())
      throw new ServiceUnavailableException(NO_SERVER_VOICE);
    const call = await this.registry.wait(businessId, id, WAIT_FOR_CALL_MS);
    if (!call) throw new NotFoundException(CALL_GONE);
    try {
      return await this.voice.engine.generate(call.text, call, businessId);
    } catch (error) {
      if (error instanceof VoiceUnavailable)
        throw new ServiceUnavailableException(NO_SERVER_VOICE);
      throw error;
    }
  }

  private react(businessId: string, event: RealtimeEvent) {
    const { engine } = this.voice;
    if (!engine.available()) return;
    switch (event.type) {
      case 'ticket.called':
        if (event.voice) this.remember(businessId, event.voice);
        return this.warmWaiting(businessId);
      case 'voice.test':
        return this.remember(businessId, event.voice);
      case 'queue.changed':
      case 'admissions.changed':
      case 'board.changed':
        // Alguien llegó, lo movieron de fila o cambió de consultorio.
        return this.warmWaiting(businessId);
      case 'settings.changed':
        // Lo que faltaba por preparar se diría con la voz o la frase de antes.
        engine.discardWarm(businessId);
        this.warmTest(businessId);
        return this.warmWaiting(businessId);
      case 'day.changed':
        // Regla 12: nada de ayer, con nombres, queda en memoria.
        this.registry.clear(businessId);
        engine.clear(businessId);
        return;
    }
  }

  /** Regla 2: apuntado sin esperar y el audio empieza ya, con prioridad de llamado. */
  private remember(businessId: string, v: CallVoice) {
    const call = {
      text: v.text,
      speed: v.speed,
      gender: v.gender,
      speaker: v.speaker,
    };
    this.registry.remember(businessId, v.id, call);
    this.voice.engine
      .generate(call.text, call, businessId)
      .catch(() => undefined);
  }

  /**
   * SPEC-53: el audio de cada persona que espera, listo antes de que la llamen;
   * el que ya está no se repite. Nunca falla hacia quien publicó: una consulta
   * por negocio a la vez y, si algo cambia mientras tanto, se vuelve a mirar.
   */
  private warmWaiting(businessId: string) {
    if (this.warming.has(businessId)) {
      this.warming.set(businessId, true);
      return;
    }
    this.warming.set(businessId, false);
    void this.board
      .upcomingVoices(businessId)
      .then((list) =>
        list.forEach((s) => this.voice.engine.warm(s.text, s, businessId)),
      )
      .catch((error: unknown) =>
        // Sin textos en el log: llevan nombres de pacientes.
        this.logger.warn(
          `No se pudo preparar la voz de la fila: ${error instanceof Error ? error.message : String(error)}`,
        ),
      )
      .finally(() => {
        const again = this.warming.get(businessId);
        this.warming.delete(businessId);
        if (again) this.warmWaiting(businessId);
      });
  }

  /** SPEC-23, regla 10: la frase de prueba, lista antes de pulsar "Probar". */
  private warmTest(businessId: string) {
    void this.manager
      .findOne(BusinessSettings, {
        where: { businessId },
        select: { businessId: true, voice: true },
      })
      .then((row) => {
        const voice = storedVoice(row?.voice);
        if (!row || !voice.enabled) return;
        this.voice.engine.warm(
          callText(voice, EXAMPLE_SLOT),
          voice,
          businessId,
        );
      })
      .catch(() => {});
  }
}
