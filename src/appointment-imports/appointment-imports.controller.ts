import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  Post,
  Query,
  UploadedFile,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { AppointmentImportsService } from './appointment-imports.service';
import { parseFormat } from './dto/import-format.dto';
import { PurgeDto, PurgePreviewDto } from './dto/purge.dto';
import {
  FileTooLargeFilter,
  MAX_FILE_BYTES,
} from './filters/file-too-large.filter';

/** Multer entrega el nombre en latin1: así se leen las tildes. */
function fileNameOf(file: Express.Multer.File): string {
  return Buffer.from(file.originalname, 'latin1')
    .toString('utf8')
    .trim()
    .slice(0, 200);
}

const importedFile = (file: Express.Multer.File | undefined) =>
  file && { name: fileNameOf(file), data: new Uint8Array(file.buffer) };

/** Carga diaria del reporte y purga (SPEC-10). Rutas bajo `appointments`. */
@ApiTags('Appointments')
@Controller('appointments')
export class AppointmentImportsController {
  constructor(private readonly importsService: AppointmentImportsService) {}

  /** Admin y operador: los dos abren el hospital por la mañana. */
  @Post('import')
  @RequireSection('appointments', 'agenda')
  @UseFilters(FileTooLargeFilter)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        confirmPastDays: { type: 'string', example: 'true' },
        format: {
          type: 'string',
          description:
            'JSON del formato configurado (SPEC-49). Solo administrador; se guarda al cargar.',
        },
      },
    },
  })
  import(
    @GetUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('confirmPastDays') confirmPastDays: unknown,
    @Body('format') format: unknown,
    @Ip() ip: string,
  ) {
    return this.importsService.import(
      user,
      importedFile(file),
      {
        confirmPastDays: confirmPastDays === 'true',
        chosen: parseFormat(format),
      },
      ip || null,
    );
  }

  /** Cómo se leería el archivo con ese formato (SPEC-49). No escribe nada. */
  @Post('import/preview')
  @HttpCode(200)
  @Auth(UserRole.ADMIN)
  @UseFilters(FileTooLargeFilter)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        format: { type: 'string', description: 'JSON del formato a probar.' },
      },
    },
  })
  previewImport(
    @GetUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('format') format: unknown,
    @Ip() ip: string,
  ) {
    return this.importsService.previewImport(
      user,
      importedFile(file),
      parseFormat(format, 'Vista previa'),
      ip || null,
    );
  }

  @Get('purge')
  @Auth(UserRole.ADMIN)
  previewPurge(
    @GetUser() user: AuthenticatedUser,
    @Query() query: PurgePreviewDto,
    @Ip() ip: string,
  ) {
    return this.importsService.previewPurge(user, query.before, ip || null);
  }

  @Post('purge')
  @HttpCode(200)
  @Auth(UserRole.ADMIN)
  purge(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: PurgeDto,
    @Ip() ip: string,
  ) {
    return this.importsService.purge(user, dto, ip || null);
  }
}
