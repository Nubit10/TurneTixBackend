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
import type { RealtimeEvent } from '../realtime/interfaces/realtime-event';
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
/** Cuántos de la cabeza de la fila de un médico se precalientan. */
const WARM_AHEAD = 3;

const CALL_GONE = 'Ese llamado ya no está disponible.';
const BAD_ID = 'Llamado no válido.';

/**
 * El audio de cada llamado (SPEC-23): lo apunta al publicarse, lo entrega por
 * su `id` y prepara de antemano el de quienes esperan. Nunca tumba un
 * llamado ni una llegada: la voz es aparte.
 */
@Injectable()
export class VoiceAudioService implements OnModuleDestroy {
  private readonly logger = new Logger(VoiceAudioService.name);
  private readonly registry = new VoiceRegistry();
  /** Médicos cuya fila se está precalentando → si cambió entre tanto. */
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
        // Regla 9: el siguiente, desde el consultorio de este llamado.
        if (event.slot.professionalId)
          this.warmQueue(businessId, event.slot.professionalId);
        return;
      case 'voice.test':
        return this.remember(businessId, event.voice);
      case 'queue.changed':
        // Regla 8: llegó (o se movió) alguien a la fila de ese médico.
        if (event.professionalId)
          this.warmQueue(businessId, event.professionalId);
        return;
      case 'settings.changed':
        // Regla 10 (v2): la frase de prueba, lista antes de pulsar "Probar".
        void this.manager
          .findOne(BusinessSettings, {
            where: { businessId },
            select: { businessId: true, voice: true },
          })
          .then((row) => row && this.warmTest(businessId, row.voice))
          .catch(() => {});
        return;
      case 'day.changed':
        // Regla 12: nada de ayer, con nombres, queda en memoria.
        this.registry.clear(businessId);
        engine.clear(businessId);
        return;
    }
  }

  /** Regla 2: apuntado sin esperar y el audio empieza ya, con prioridad de llamado. */
  private remember(
    businessId: string,
    v: { id: string; text: string; speed: number; gender: 'female' | 'male' },
  ) {
    const call = { text: v.text, speed: v.speed, gender: v.gender };
    this.registry.remember(businessId, v.id, call);
    this.voice.engine
      .generate(call.text, call, businessId)
      .catch(() => undefined);
  }

  /**
   * Regla 11: nunca falla hacia quien publicó. Una consulta por médico a la
   * vez; si la fila cambia mientras tanto, se vuelve a mirar al terminar.
   */
  private warmQueue(businessId: string, professionalId: string) {
    const key = `${businessId}|${professionalId}`;
    if (this.warming.has(key)) {
      this.warming.set(key, true);
      return;
    }
    this.warming.set(key, false);
    void this.board
      .upcomingVoices(businessId, professionalId, WARM_AHEAD)
      // Sin textos en el log: llevan nombres de pacientes.
      .then((list) =>
        list.forEach((s) => this.voice.engine.warm(s.text, s, businessId)),
      )
      .catch((error: unknown) =>
        this.logger.warn(
          `No se pudo precalentar la fila: ${error instanceof Error ? error.message : String(error)}`,
        ),
      )
      .finally(() => {
        const again = this.warming.get(key);
        this.warming.delete(key);
        if (again) this.warmQueue(businessId, professionalId);
      });
  }

  private warmTest(businessId: string, raw: unknown) {
    const voice = storedVoice(raw);
    if (!voice.enabled) return;
    this.voice.engine.warm(
      callText(voice, EXAMPLE_SLOT),
      { speed: voice.speed, gender: voice.gender },
      businessId,
    );
  }
}
