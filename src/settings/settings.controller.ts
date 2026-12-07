import { Body, Controller, Get, Ip, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { UpdateCloseRulesDto } from './dto/update-close-rules.dto';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { SettingsService } from './settings.service';

/** Los ajustes del negocio del token: no hay ids en la URL. */
@ApiTags('Settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  @RequireSection('settings', 'display')
  findMine(@GetUser() user: AuthenticatedUser) {
    return this.settingsService.findMine(user);
  }

  /** Con solo `display` se guarda únicamente el volumen. */
  @Put()
  @RequireSection('settings', 'display')
  update(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: UpdateSettingsDto,
    @Ip() ip: string,
  ) {
    return this.settingsService.update(user, dto, ip || null);
  }

  @Get('close-rules')
  @RequireSection('settings')
  closeRules(@GetUser() user: AuthenticatedUser) {
    return this.settingsService.closeRules(user);
  }

  @Put('close-rules')
  @RequireSection('settings')
  updateCloseRules(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: UpdateCloseRulesDto,
    @Ip() ip: string,
  ) {
    return this.settingsService.updateCloseRules(user, dto, ip || null);
  }

  /** Los nombres renombrados del menú, para cualquier cuenta del negocio. */
  @Get('section-names')
  @Auth(UserRole.ADMIN, UserRole.OPERATOR)
  sectionNames(@GetUser() user: AuthenticatedUser) {
    return this.settingsService.sectionNames(user);
  }
}
