import {
  Controller,
  Get,
  Header,
  Headers,
  Ip,
  Query,
  Req,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { BoardService } from '../board/board.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  columnsForScreen,
  eventForScreen,
  slotsForScreen,
} from '../screen-filter/helpers/screen-filter';
import { ScreenFilterService } from '../screen-filter/screen-filter.service';
import { GetScreen } from './decorators/get-screen.decorator';
import { ScreenSessionGuard } from './guards/screen-session.guard';
import { type ScreenSession, ScreensService } from './screens.service';

/** Lo que ve el televisor conectado: su cartelera y su canal (SPEC-20/30/31). */
@ApiTags('Screens')
@ApiBearerAuth()
@UseGuards(ScreenSessionGuard)
@Controller('screens')
export class ScreenBoardController {
  constructor(
    private readonly board: BoardService,
    private readonly realtime: RealtimeService,
    private readonly screens: ScreensService,
    private readonly screenFilter: ScreenFilterService,
  ) {}

  /**
   * La misma foto que el personal (SPEC-19), solo con lo que muestra ESTE
   * televisor (SPEC-30), y su diseño y contenido en `screen` (SPEC-31). El de
   * publicidad (SPEC-35) no recibe casillas: ni turnos ni pacientes.
   */
  @Get('board')
  @Header('Cache-Control', 'no-store')
  async photo(@GetScreen() screen: ScreenSession) {
    const [photo, filter, display] = await Promise.all([
      this.board.photo(screen.businessId),
      this.screenFilter.fresh(screen.businessId),
      this.screens.displayFor(screen.screenId, screen),
    ]);
    const slots = display.adsOnly
      ? []
      : slotsForScreen(photo.slots, screen.screenId, filter);
    const columns = columnsForScreen(
      photo.settings.columns,
      screen.screenId,
      filter,
    );
    return {
      ...photo,
      slots,
      settings: { ...photo.settings, columns },
      screen: display,
    };
  }

  @Sse('stream')
  async stream(
    @GetScreen() screen: ScreenSession,
    @Headers('last-event-id') lastEventId: string | undefined,
    @Query('since') since: string | undefined,
    @Headers('user-agent') agent: string | undefined,
    @Ip() ip: string,
    @Req() request: Request,
  ) {
    this.screens.noteConnection(screen, agent ?? null);
    // Cargado al abrir; en cada aviso se lee el último.
    await this.screenFilter.fresh(screen.businessId);
    const { businessId, screenId } = screen;
    return this.realtime.open({
      businessId: screen.businessId,
      ip: ip || null,
      mark: lastEventId || since || null,
      response: request.res as Response,
      onOpen: this.realtime.watchDevice(screenId, screen.deviceId),
      adapt: (event) =>
        eventForScreen(
          event,
          screenId,
          this.screenFilter.current(businessId),
          screen.voice,
        ),
    });
  }
}
