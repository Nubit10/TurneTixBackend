import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { CloudinaryService } from './cloudinary.service';
import { BusinessMedia } from './entities/business-media.entity';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';

/**
 * Archivos del negocio en Cloudinary: el servicio de Cloudinary (global, lo
 * usa el logo de SPEC-24) y la galería de imágenes y videos (SPEC-26).
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([BusinessMedia]), AuthModule],
  controllers: [MediaController],
  providers: [CloudinaryService, MediaService],
  exports: [CloudinaryService],
})
export class MediaModule {}
