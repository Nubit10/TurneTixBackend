import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { IntegrationAwareExceptionFilter } from './integrations/api/integration-exception.filter';

async function bootstrap() {
  // rawBody: el webhook entrante verifica la firma sobre el cuerpo crudo (SPEC-32).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  // WebSocket estándar (`ws`) para /api/v1/integration/ws (SPEC-32, D2).
  app.useWebSocketAdapter(new WsAdapter(app));
  const logger = new Logger('Bootstrap');
  const configService = app.get(ConfigService);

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
    new ValidationPipe({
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
  await app.listen(port);
  logger.log(`App corriendo en el puerto ${port}`);
}

void bootstrap();
