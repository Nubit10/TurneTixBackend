import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Ip,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseFilters,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiExcludeEndpoint,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  AppointmentBatchDto,
  AppointmentBodyDto,
  CancelDto,
  OfficeUpsertDto,
  ProfessionalUpsertDto,
  ReplaceDayDto,
  ServiceUpsertDto,
  WalkInDto,
} from '../dto/command.dto';
import { CommandsService, Envelope, Reply } from '../core/commands.service';
import { IntegrationAuthService } from '../core/integration-auth.service';
import { IntegrationExceptionFilter } from './integration-exception.filter';
import { fail } from '../helpers/integration-error';

const IDEMPOTENCY = ApiHeader({
  name: 'Idempotency-Key',
  required: false,
  description:
    'Un id único por operación (p. ej. un UUID). Repetirlo en 24 h devuelve la misma respuesta sin repetir el efecto.',
});

type Raw = Record<string, unknown>;
const obj = (body: unknown): Raw =>
  body && typeof body === 'object' && !Array.isArray(body) ? (body as Raw) : {};

/**
 * API de integración (SPEC-32, rutas 1–16). Cada ruta arma el SOBRE del
 * comando y lo pasa al núcleo, el mismo que usan el webhook y el WebSocket.
 */
@ApiTags('Integration API')
@ApiBearerAuth('integration-key')
@UseFilters(IntegrationExceptionFilter)
@Controller('v1/integration')
export class IntegrationApiController {
  constructor(
    private readonly auth: IntegrationAuthService,
    private readonly commands: CommandsService,
  ) {}

  private async run(
    authorization: string | undefined,
    ip: string,
    res: Response,
    envelope: Envelope,
  ) {
    const key = authorization?.replace(/^Bearer\s+/i, '');
    const ctx = await this.auth.byApiKey(key, ip || null);
    const reply = await this.commands.execute(ctx, envelope);
    return this.answer(res, reply);
  }

  private answer(res: Response, reply: Reply) {
    res.status(reply.status);
    const retryAfter = reply.error?.retryAfter;
    if (typeof retryAfter === 'number')
      res.setHeader('Retry-After', String(retryAfter));
    return reply.ok ? reply.data : reply.error;
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: '1 · Probar la llave',
    description:
      'Devuelve la conexión, sus permisos y el negocio (código, zona horaria, hoy).',
  })
  me(
    @Headers('authorization') a: string,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, { type: 'ping' });
  }

  @Get('catalog')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: '2 · Catálogo',
    description:
      'Servicios, profesionales y consultorios con sus claves externas. Permiso catalog:read.',
  })
  catalog(
    @Headers('authorization') a: string,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, { type: 'catalog.get' });
  }

  @Put('catalog/services/:key')
  @IDEMPOTENCY
  @ApiParam({ name: 'key', description: 'Clave del servicio en su sistema.' })
  @ApiBody({
    type: ServiceUpsertDto,
    description: 'Sin `key` (va en la ruta).',
  })
  @ApiOperation({
    summary: '3 · Crear o actualizar un servicio',
    description: 'Permiso catalog:write. 201 si lo creó, 200 si lo actualizó.',
  })
  service(
    @Headers('authorization') a: string,
    @Headers('idempotency-key') idem: string,
    @Ip() ip: string,
    @Param('key') key: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, {
      id: idem,
      type: 'catalog.service.upsert',
      data: { ...obj(body), key },
    });
  }

  @Put('catalog/professionals/:key')
  @IDEMPOTENCY
  @ApiParam({
    name: 'key',
    description: 'Clave del profesional en su sistema.',
  })
  @ApiBody({
    type: ProfessionalUpsertDto,
    description: 'Sin `key` (va en la ruta).',
  })
  @ApiOperation({
    summary: '4 · Crear o actualizar un profesional',
    description:
      'Permiso catalog:write. Nunca borra: para retirarlo, isActive: false.',
  })
  professional(
    @Headers('authorization') a: string,
    @Headers('idempotency-key') idem: string,
    @Ip() ip: string,
    @Param('key') key: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, {
      id: idem,
      type: 'catalog.professional.upsert',
      data: { ...obj(body), key },
    });
  }

  @Put('catalog/offices/:key')
  @IDEMPOTENCY
  @ApiParam({
    name: 'key',
    description: 'Clave del consultorio en su sistema.',
  })
  @ApiBody({ type: OfficeUpsertDto, description: 'Sin `key` (va en la ruta).' })
  @ApiOperation({
    summary: '5 · Crear o actualizar un consultorio',
    description: 'Permiso catalog:write.',
  })
  office(
    @Headers('authorization') a: string,
    @Headers('idempotency-key') idem: string,
    @Ip() ip: string,
    @Param('key') key: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, {
      id: idem,
      type: 'catalog.office.upsert',
      data: { ...obj(body), key },
    });
  }

  @Post('appointments/batch')
  @IDEMPOTENCY
  @ApiBody({ type: AppointmentBatchDto })
  @ApiOperation({
    summary: '7 · Varias citas de una vez',
    description:
      'Hasta 500. Cada una como la ruta 6; una que falla no tumba las demás. Permiso appointments:write.',
  })
  batch(
    @Headers('authorization') a: string,
    @Headers('idempotency-key') idem: string,
    @Ip() ip: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, {
      id: idem,
      type: 'appointment.batch',
      data: body,
    });
  }

  @Put('appointments/day/:date')
  @IDEMPOTENCY
  @ApiParam({ name: 'date', example: '2026-12-11' })
  @ApiBody({ type: ReplaceDayDto, description: 'Sin `date` (va en la ruta).' })
  @ApiOperation({
    summary: '8 · Reemplazar la agenda del día',
    description:
      'La lista COMPLETA del día. Las citas que esta conexión creó para ese día y no vienen se cancelan. Permiso appointments:write.',
  })
  replaceDay(
    @Headers('authorization') a: string,
    @Headers('idempotency-key') idem: string,
    @Ip() ip: string,
    @Param('date') date: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, {
      id: idem,
      type: 'appointment.replaceDay',
      data: { ...obj(body), date },
    });
  }

  @Put('appointments/:externalId')
  @IDEMPOTENCY
  @ApiParam({
    name: 'externalId',
    description: 'El id de la cita en su sistema.',
  })
  @ApiBody({ type: AppointmentBodyDto })
  @ApiOperation({
    summary: '6 · Crear o actualizar una cita',
    description:
      '201 si la creó, 200 si la actualizó o no cambió. status: CANCELLED la cancela. Permiso appointments:write.',
  })
  upsert(
    @Headers('authorization') a: string,
    @Headers('idempotency-key') idem: string,
    @Ip() ip: string,
    @Param('externalId') externalId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, {
      id: idem,
      type: 'appointment.upsert',
      data: { ...obj(body), externalId },
    });
  }

  @Post('appointments/:externalId/cancel')
  @HttpCode(200)
  @IDEMPOTENCY
  @ApiBody({ type: CancelDto, description: 'Solo `reason` (opcional).' })
  @ApiOperation({
    summary: '9 · Cancelar una cita',
    description: 'Permiso appointments:write. Cancelar dos veces no es error.',
  })
  cancel(
    @Headers('authorization') a: string,
    @Headers('idempotency-key') idem: string,
    @Ip() ip: string,
    @Param('externalId') externalId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, {
      id: idem,
      type: 'appointment.cancel',
      data: { ...obj(body), externalId },
    });
  }

  @Get('appointments')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: '10 · Listar citas',
    description:
      '?date= o ?from=&to= (≤ 31 días), ?status=, ?limit= (≤ 500), ?offset=. Sin datos del paciente. Permiso appointments:read.',
  })
  list(
    @Headers('authorization') a: string,
    @Ip() ip: string,
    @Query() query: Raw,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, { type: 'appointment.list', data: query });
  }

  @Get('appointments/:externalId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: '11 · Una cita y su turno',
    description: 'Permiso appointments:read.',
  })
  get(
    @Headers('authorization') a: string,
    @Ip() ip: string,
    @Param('externalId') externalId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, {
      type: 'appointment.get',
      data: { externalId },
    });
  }

  @Post('appointments/:externalId/arrival')
  @IDEMPOTENCY
  @ApiOperation({
    summary: '12 · El paciente llegó',
    description:
      'Crea el turno en la fila del médico (solo citas de hoy). 201 nuevo, 200 si ya estaba. Permiso arrivals:write.',
  })
  arrival(
    @Headers('authorization') a: string,
    @Headers('idempotency-key') idem: string,
    @Ip() ip: string,
    @Param('externalId') externalId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, {
      id: idem,
      type: 'appointment.arrival',
      data: { externalId },
    });
  }

  @Post('walk-in-tickets')
  @IDEMPOTENCY
  @ApiBody({ type: WalkInDto })
  @ApiOperation({
    summary: '13 · Turno por orden de llegada',
    description:
      'Sin cita, en la fila compartida del servicio. Permiso walk-in:write.',
  })
  walkIn(
    @Headers('authorization') a: string,
    @Headers('idempotency-key') idem: string,
    @Ip() ip: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, {
      id: idem,
      type: 'walkIn.create',
      data: body,
    });
  }

  @Get('tickets')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: '14 · Turnos del día',
    description:
      '?date= (por defecto hoy). Estado, consultorio y hora de cada paso. Permiso tickets:read.',
  })
  tickets(
    @Headers('authorization') a: string,
    @Ip() ip: string,
    @Query() query: Raw,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, { type: 'ticket.list', data: query });
  }

  @Get('events')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: '15 · Consultar eventos',
    description:
      '?after=<id del último evento visto>&limit=≤500 → { events, next, hasMore }. Sin after: los últimos. 410 si el cursor tiene más de 7 días. Permiso events:read.',
  })
  events(
    @Headers('authorization') a: string,
    @Ip() ip: string,
    @Query() query: Raw,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(a, ip, res, { type: 'event.list', data: query });
  }

  /** 16 · Webhook entrante: el sobre completo (o una lista), firmado. */
  @Post('webhook')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async webhook(
    @Headers('x-digiturno-integration') integrationId: string,
    @Headers('x-digiturno-signature') signature: string,
    @Ip() ip: string,
    @Req() req: Request & { rawBody?: Buffer },
    @Body() body: unknown,
  ) {
    const raw = req.rawBody?.toString('utf8') ?? JSON.stringify(body ?? null);
    const ctx = await this.auth.bySignature(
      integrationId,
      signature,
      raw,
      ip || null,
    );
    if (Array.isArray(body)) {
      if (body.length > 500)
        throw fail('too_many_items', 'Como mucho 500 sobres por petición.');
      const replies: Reply[] = [];
      for (const [i, envelope] of body.entries()) {
        if (i > 0) this.auth.hit(ctx);
        replies.push(await this.commands.execute(ctx, envelope as Envelope));
      }
      return replies;
    }
    return this.commands.execute(ctx, body as Envelope);
  }
}
