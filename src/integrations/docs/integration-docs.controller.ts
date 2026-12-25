import { Controller, Get, Header, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { integrationManifest } from './integration-manifest';

/**
 * Público, sin llave (SPEC-32, ruta 18): el manifiesto con el que el frontend
 * arma la página de desarrolladores. El OpenAPI (ruta 19) lo sirve main.ts.
 */
@ApiExcludeController()
@Controller('v1/integration')
export class IntegrationDocsController {
  @Get('spec')
  @Header('Cache-Control', 'public, max-age=300')
  spec(@Req() req: Request) {
    const proto =
      (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0] ??
      req.protocol;
    return integrationManifest(`${proto}://${publicHost(req)}`);
  }
}

/**
 * El dominio por el que entró la petición. El frontend reenvía y cambia `Host`
 * por el de esta máquina: sin esto, la guía le daba a los desarrolladores una
 * dirección interna que nadie puede abrir (SPEC-57).
 */
function publicHost(req: Request): string {
  const forwarded = req.get('x-forwarded-host')?.split(',')[0].trim() ?? '';
  return /^[\w.-]+(:\d{1,5})?$/.test(forwarded)
    ? forwarded
    : (req.get('host') ?? '');
}
