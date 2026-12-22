import { AnnounceSettingsChanged } from '../realtime/decorators/announce-settings-changed.decorator';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  Post,
  Put,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { sendAudio } from '../voice/voice-audio.controller';
import { ApiTags } from '@nestjs/swagger';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { UpdateBoardSettingsDto } from '../board/dto/board-settings.dto';
import {
  UpdateVoiceSettingsDto,
  VoiceSettingsDto,
} from './dto/voice-settings.dto';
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
  @AnnounceSettingsChanged()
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
  @AnnounceSettingsChanged()
  @RequireSection('settings')
  updateCloseRules(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: UpdateCloseRulesDto,
    @Ip() ip: string,
  ) {
    return this.settingsService.updateCloseRules(user, dto, ip || null);
  }

  /** La cartelera de la sala: columnas, abreviaturas y fondo (SPEC-19). */
  @Get('board')
  @RequireSection('settings')
  boardSettings(@GetUser() user: AuthenticatedUser) {
    return this.settingsService.boardSettings(user);
  }

  @Put('board')
  @AnnounceSettingsChanged()
  @RequireSection('settings')
  updateBoard(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: UpdateBoardSettingsDto,
    @Ip() ip: string,
  ) {
    return this.settingsService.updateBoard(user, dto, ip || null);
  }

  /** La voz del llamado: qué se dice y cómo (SPEC-22). */
  @Get('voice')
  @RequireSection('settings')
  voiceSettings(@GetUser() user: AuthenticatedUser) {
    return this.settingsService.voiceSettings(user);
  }

  @Put('voice')
  @AnnounceSettingsChanged()
  @RequireSection('settings')
  updateVoice(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: UpdateVoiceSettingsDto,
    @Ip() ip: string,
  ) {
    return this.settingsService.updateVoice(user, dto, ip || null);
  }

  /** Lo que se diría con lo que está en pantalla, sin guardar. */
  @Post('voice/preview')
  @HttpCode(200)
  @RequireSection('settings')
  previewVoice(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: VoiceSettingsDto,
  ) {
    return this.settingsService.previewVoice(user, dto);
  }

  /** "Probar en los TV": suena en todas las pantallas del negocio. */
  @Post('voice/test')
  @HttpCode(200)
  @RequireSection('settings')
  testVoice(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: VoiceSettingsDto,
    @Ip() ip: string,
  ) {
    return this.settingsService.testVoice(user, dto, ip || null);
  }

  /** "Escuchar" (SPEC-23): el audio del ejemplo, sin guardar; 503 sin voz del servidor. */
  @Post('voice/listen')
  @HttpCode(200)
  @RequireSection('settings')
  async listenVoice(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: VoiceSettingsDto,
    @Query('officeId', new ParseUUIDPipe({ optional: true }))
    officeId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const audio = await this.settingsService.listenVoice(user, dto, officeId);
    return sendAudio(res, audio, 'no-store');
  }

  /** Los nombres renombrados del menú, para cualquier cuenta del negocio. */
  @Get('section-names')
  @Auth(UserRole.ADMIN, UserRole.ADMISSIONS, UserRole.PORTER)
  sectionNames(@GetUser() user: AuthenticatedUser) {
    return this.settingsService.sectionNames(user);
  }
}
