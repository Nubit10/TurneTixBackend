import { Controller, Get, Header } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import { requireBusiness } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { BoardService } from './board.service';

/** La cartelera de la sala para las pantallas del personal (SPEC-19). */
@ApiTags('Board')
@Controller('tickets')
export class BoardController {
  constructor(private readonly boardService: BoardService) {}

  @Get('board')
  @Header('Cache-Control', 'no-store')
  @RequireSection('tickets', 'display', 'open-screen', 'arrivals')
  photo(@GetUser() user: AuthenticatedUser) {
    return this.boardService.photo(requireBusiness(user));
  }
}
