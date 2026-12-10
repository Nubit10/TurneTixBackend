import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BoardModule } from '../board/board.module';
import { ScreensModule } from '../screens/screens.module';
import { VoiceAudioController } from './voice-audio.controller';
import { VoiceAudioService } from './voice-audio.service';
import { VoiceEngineService } from './voice-engine.service';

/**
 * El motor de voz es uno solo y no depende de nadie: global, para que
 * Ajustes lo use ("Escuchar", `serverVoice`) sin importar este módulo.
 */
@Global()
@Module({
  providers: [VoiceEngineService],
  exports: [VoiceEngineService],
})
export class VoiceEngineModule {}

/** El audio de los llamados (SPEC-23). */
@Module({
  controllers: [VoiceAudioController],
  providers: [VoiceAudioService],
  imports: [AuthModule, BoardModule, ScreensModule],
})
export class VoiceModule {}
