import { Controller, Get, Header } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Siempre se pregunta si cambió (ETag): un televisor pasa meses sin cerrar. */
const FRESH = 'no-cache';

const page = (name: string) =>
  readFileSync(join(__dirname, 'page', name), 'utf8');

/**
 * La cartelera liviana (SPEC-51): una página para el navegador de cualquier
 * televisor. Pública y sin datos: el televisor se vincula con su código y lee
 * todo por las rutas de `/screens`, igual que la cartelera del frontend.
 */
@ApiTags('Screens')
@Controller('tv')
export class TvLiteController {
  private readonly html = page('index.html');
  private readonly script = page('app.js');
  private readonly style = page('app.css');

  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', FRESH)
  index() {
    return this.html;
  }

  @Get('app.js')
  @Header('Content-Type', 'application/javascript; charset=utf-8')
  @Header('Cache-Control', FRESH)
  app() {
    return this.script;
  }

  @Get('app.css')
  @Header('Content-Type', 'text/css; charset=utf-8')
  @Header('Cache-Control', FRESH)
  css() {
    return this.style;
  }
}
