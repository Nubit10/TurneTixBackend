import {
  Controller,
  Delete,
  Get,
  Ip,
  Param,
  Put,
  Res,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { GetScreen } from '../screens/decorators/get-screen.decorator';
import { ScreenSessionGuard } from '../screens/guards/screen-session.guard';
import type { ScreenSession } from '../screens/screens.service';
import { BrandService } from './brand.service';
import {
  LogoTooLargeFilter,
  MAX_LOGO_BYTES,
} from './filters/logo-too-large.filter';

/** El logo del negocio (SPEC-24). */
@ApiTags('Brand')
@Controller()
export class BrandController {
  constructor(private readonly brandService: BrandService) {}

  /** Cualquier pantalla del personal pinta el logo. */
  @Get('brand')
  @Auth()
  @ApiBearerAuth()
  status(@GetUser() user: AuthenticatedUser) {
    return this.brandService.statusOf(user);
  }

  @Put('brand/logo')
  @RequireSection('settings')
  @ApiBearerAuth()
  @UseFilters(LogoTooLargeFilter)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_LOGO_BYTES, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  upload(
    @GetUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Ip() ip: string,
  ) {
    return this.brandService.upload(
      user,
      file ? new Uint8Array(file.buffer) : undefined,
      ip || null,
    );
  }

  @Delete('brand/logo')
  @RequireSection('settings')
  @ApiBearerAuth()
  remove(@GetUser() user: AuthenticatedUser, @Ip() ip: string) {
    return this.brandService.remove(user, ip || null);
  }

  /**
   * PÚBLICA A PROPÓSITO (D2, como el monolito): el logo sale en la pantalla
   * de vincular el TV y en la del PIN, sin sesión. No dice nada que no se vea
   * ya en la sala. Redirige a Cloudinary: la imagen no pasa por aquí.
   */
  @Get('brand/logo/:business')
  async publicLogo(@Param('business') business: string, @Res() res: Response) {
    const url = await this.brandService.publicUrl(business);
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.redirect(302, url);
  }

  /** El televisor vinculado (Bearer de SPEC-20). */
  @Get('screens/brand')
  @UseGuards(ScreenSessionGuard)
  @ApiBearerAuth()
  screenStatus(@GetScreen() screen: ScreenSession) {
    return this.brandService.status(screen.businessId);
  }
}
