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
} from '../screen-groups/helpers/group-filter';
import { ScreenGroupFilterService } from '../screen-groups/screen-group-filter.service';
import { GetScreen } from './decorators/get-screen.decorator';
import { ScreenSessionGuard } from './guards/screen-session.guard';
import { type ScreenSession, ScreensService } from './screens.service';

/** Lo que ve el televisor vinculado: la cartelera y su canal (SPEC-20). */
@ApiTags('Screens')
@ApiBearerAuth()
@UseGuards(ScreenSessionGuard)
@Controller('screens')
export class ScreenBoardController {
  constructor(
    private readonly board: BoardService,
    private readonly realtime: RealtimeService,
    private readonly screens: ScreensService,
    private readonly groupFilter: ScreenGroupFilterService,
  ) {}

  /**
   * La misma foto que el personal (SPEC-19), del negocio del televisor; con
   * grupo (SPEC-21), solo sus casillas y su columna Servicio.
   */
  @Get('board')
  @Header('Cache-Control', 'no-store')
  async photo(@GetScreen() screen: ScreenSession) {
    const [photo, filter] = await Promise.all([
      this.board.photo(screen.businessId),
      this.groupFilter.fresh(screen.businessId),
    ]);
    const slots = slotsForScreen(photo.slots, screen.screenId, filter);
    const columns = columnsForScreen(
      photo.settings.columns,
      screen.screenId,
      filter,
    );
    if (slots === photo.slots && columns === photo.settings.columns)
      return photo;
    return { ...photo, slots, settings: { ...photo.settings, columns } };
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
    // Cargado al abrir; en cada aviso se lee el último (regla 13).
    await this.groupFilter.fresh(screen.businessId);
    const { businessId, screenId } = screen;
    return this.realtime.open({
      businessId: screen.businessId,
      ip: ip || null,
      mark: lastEventId || since || null,
      response: request.res as Response,
      onOpen: this.realtime.watchScreen(screen.screenId),
      adapt: (event) =>
        eventForScreen(event, screenId, this.groupFilter.current(businessId)),
    });
  }
}
