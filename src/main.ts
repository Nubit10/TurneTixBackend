import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { listenHost, reviewSettings } from './common/helpers/startup';
import { CleanInputPipe } from './common/pipes/clean-input.pipe';
import { IntegrationsModule } from './integrations/integrations.module';
import { IntegrationAwareExceptionFilter } from './integrations/api/integration-exception.filter';

/** Un poco más que el minuto que nginx y Next guardan abierta una conexión. */
const KEEP_ALIVE_MS = 65_000;

async function bootstrap() {
  // rawBody: el webhook entrante verifica la firma sobre el cuerpo crudo (SPEC-32).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  // WebSocket estándar (`ws`) para /api/v1/integration/ws (SPEC-32, D2).
  app.useWebSocketAdapter(new WsAdapter(app));
  const logger = new Logger('Bootstrap');
  const configService = app.get(ConfigService);
  const read = (name: string) => configService.get<string>(name);

  // Lo que falta para salir a internet se dice al arrancar (SPEC-57).
  const { errors, warnings } = reviewSettings(read);
  for (const warning of warnings) logger.warn(warning);
  if (errors.length) {
    for (const error of errors) logger.error(error);
    await app.close();
    process.exit(1);
  }
  // Una promesa que nadie esperó no puede apagar el turnero de un hospital.
  process.on('unhandledRejection', (reason) =>
    logger.error(
      'Quedó un error sin atender.',
      reason instanceof Error ? reason.stack : String(reason),
    ),
  );

  // 500 citas en un lote de una integración pasan de los 100 KB de fábrica.
  app.useBodyParser('json', { limit: '1mb' });
  app.disable('x-powered-by');
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  // TRUST_PROXY=1 solo con un proxy delante que sea el único camino a la API:
  // la IP pasa a ser la ÚLTIMA de X-Forwarded-For (la que escribe el proxy),
  // nunca la primera, que la inventa el cliente (SPEC-03).
  if (configService.get<string>('TRUST_PROXY') === '1')
    app.set('trust proxy', 1);

  app.setGlobalPrefix('api');
  // Errores con `code` en la API de integración (SPEC-32); el resto, igual.
  app.useGlobalFilters(
    new IntegrationAwareExceptionFilter(app.getHttpAdapter()),
  );

  app.useGlobalPipes(
    new CleanInputPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const config = new DocumentBuilder()
    .setTitle('DigiTurno API')
    .setDescription('Endpoints de DigiTurno')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  // En producción no: es el mapa de todas las rutas internas (SPEC-57).
  if (read('STAGE') !== 'prod')
    SwaggerModule.setup(
      'api/docs',
      app,
      SwaggerModule.createDocument(app, config),
    );

  // OpenAPI SOLO de la API de integración, público (SPEC-32, ruta 19).
  const integrationConfig = new DocumentBuilder()
    .setTitle('DigiTurno — API de integración')
    .setDescription(
      'Conecte su sistema con DigiTurno. Guía completa y eventos: GET /api/v1/integration/spec.',
    )
    .setVersion('v1')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'dtk_live_…' },
      'integration-key',
    )
    .build();
  const integrationDoc = SwaggerModule.createDocument(app, integrationConfig, {
    include: [IntegrationsModule],
  });
  // Solo las rutas del integrador; el panel (/api/integrations) va en /api/docs.
  for (const path of Object.keys(integrationDoc.paths))
    if (!path.startsWith('/api/v1/integration/'))
      delete integrationDoc.paths[path];
  SwaggerModule.setup('api/v1/integration/docs', app, integrationDoc, {
    jsonDocumentUrl: 'api/v1/integration/openapi.json',
  });

  // CORS_ORIGINS=* acepta cualquier origen (solo para desarrollo / ngrok).
  const corsOrigins = configService.get<string>('CORS_ORIGINS') ?? '';
  const origins =
    corsOrigins.trim() === '*'
      ? true
      : corsOrigins
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean);
  app.enableCors({ origin: origins, credentials: true });

  const port = configService.get<number>('PORT') ?? 3010;
  const host = listenHost(read);
  await (host ? app.listen(port, host) : app.listen(port));
  // Si Node cierra antes que el proxy, una petición de cada tantas se pierde.
  const server = app.getHttpServer();
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  server.headersTimeout = KEEP_ALIVE_MS + 1_000;
  logger.log(`App corriendo en ${host ?? 'todas las direcciones'}:${port}`);
}

// Si no pudo arrancar, que termine: un proceso vivo que no atiende no lo
// reinicia nadie, y el aviso de arriba se comería el error (SPEC-57).
bootstrap().catch((error: unknown) => {
  new Logger('Bootstrap').error(
    'No se pudo arrancar.',
    error instanceof Error ? error.stack : String(error),
  );
  process.exit(1);
});
