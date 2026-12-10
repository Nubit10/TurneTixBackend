import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { diskStorage } from 'multer';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { ListMediaDto } from './dto/list-media.dto';
import { MediaTooLargeFilter } from './filters/media-too-large.filter';
import { MEDIA_LIMITS } from './helpers/media';
import { MediaService } from './media.service';

/** Multer entrega el nombre en latin1: así se leen las tildes. */
const fileNameOf = (file: Express.Multer.File) =>
  Buffer.from(file.originalname, 'latin1').toString('utf8').trim();

/** La galería de imágenes y videos del negocio (SPEC-26). */
@ApiTags('Media')
@ApiBearerAuth()
@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Get()
  @RequireSection('settings')
  list(@GetUser() user: AuthenticatedUser, @Query() query: ListMediaDto) {
    return this.mediaService.list(user, query.kind);
  }

  /** A disco temporal, no a memoria: un video pesa hasta 50 MB. */
  @Post()
  @RequireSection('settings')
  @UseFilters(MediaTooLargeFilter)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({ destination: tmpdir() }),
      limits: { fileSize: MEDIA_LIMITS.videoBytes, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  async upload(
    @GetUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Ip() ip: string,
  ) {
    try {
      return await this.mediaService.upload(
        user,
        file
          ? { path: file.path, size: file.size, name: fileNameOf(file) }
          : undefined,
        ip || null,
      );
    } finally {
      if (file?.path) await unlink(file.path).catch(() => undefined);
    }
  }

  @Delete(':id')
  @HttpCode(204)
  @RequireSection('settings')
  async remove(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    await this.mediaService.remove(user, id, ip || null);
  }
}
