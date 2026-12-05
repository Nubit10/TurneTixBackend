import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const logger = new Logger('Bootstrap');
  const configService = app.get(ConfigService);

  // TRUST_PROXY=1 solo con un proxy delante que sea el único camino a la API:
  // la IP pasa a ser la ÚLTIMA de X-Forwarded-For (la que escribe el proxy),
  // nunca la primera, que la inventa el cliente (SPEC-03).
  if (configService.get<string>('TRUST_PROXY') === '1')
    app.set('trust proxy', 1);

  app.setGlobalPrefix('api');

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
