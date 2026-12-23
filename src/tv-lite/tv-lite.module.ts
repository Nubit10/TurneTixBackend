import { Module } from '@nestjs/common';
import { TvLiteController } from './tv-lite.controller';

/** La cartelera para el navegador de cualquier televisor (SPEC-51). */
@Module({ controllers: [TvLiteController] })
export class TvLiteModule {}
