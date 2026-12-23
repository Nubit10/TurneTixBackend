import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import { GetScreen } from '../screens/decorators/get-screen.decorator';
import { ScreenSessionGuard } from '../screens/guards/screen-session.guard';
import { type ScreenSession, ScreensService } from '../screens/screens.service';
import type { VoiceAudio } from './engine/encoder';
import { VoiceAudioService } from './voice-audio.service';

/** El audio lleva el nombre del paciente: cache privada y corta. */
export function sendAudio(
  res: Response,
  audio: VoiceAudio,
  cacheControl: string,
): StreamableFile {
  res.setHeader('Cache-Control', cacheControl);
  return new StreamableFile(Buffer.from(audio.bytes), {
    type: audio.type,
    length: audio.bytes.byteLength,
  });
}

const CALL_CACHE = 'private, max-age=600';

const DEVICE_NO_VOICE = 'Este dispositivo está sin voz.';
const ADS_ONLY_NO_VOICE =
  'Este televisor es de publicidad: no dice los llamados.';

/** El audio de un llamado por su `voice.id` (SPEC-23). */
@ApiTags('Voice')
@ApiBearerAuth()
@Controller()
export class VoiceAudioController {
  constructor(
    private readonly voiceAudio: VoiceAudioService,
    private readonly screens: ScreensService,
  ) {}

  /** El televisor vinculado (Bearer de SPEC-20). El de publicidad: 404 (SPEC-35). */
  @Get('screens/voice/:id')
  @UseGuards(ScreenSessionGuard)
  async screenAudio(
    @GetScreen() screen: ScreenSession,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (await this.screens.isAdsOnly(screen.screenId))
      throw new NotFoundException(ADS_ONLY_NO_VOICE);
    // SPEC-38, D5: este aparato está sin voz.
    if (!screen.voice) throw new NotFoundException(DEVICE_NO_VOICE);
    const audio = await this.voiceAudio.audio(screen.businessId, id);
    return sendAudio(res, audio, CALL_CACHE);
  }

  /** La cartelera del personal y Ajustes (D3): los mismos que ven la cartelera. */
  @Get('tickets/board/voice/:id')
  @RequireSection('tickets', 'display', 'open-screen', 'arrivals', 'settings')
  async boardAudio(
    @GetUser('businessId') businessId: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const audio = await this.voiceAudio.audio(businessId, id);
    return sendAudio(res, audio, CALL_CACHE);
  }
}
