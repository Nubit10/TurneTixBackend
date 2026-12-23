import {
  BadRequestException,
  HttpException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';

interface DatabaseError {
  code?: string;
  detail?: string;
}

/**
 * Traduce errores de PostgreSQL a excepciones HTTP.
 * 23505 = violación de unicidad.
 */
export function handleDBErrors(error: unknown, logger: Logger): never {
  // Una regla rechazada dentro de la transacción ya trae su mensaje.
  if (error instanceof HttpException) throw error;
  const dbError = error as DatabaseError;

  if (dbError?.code === '23505') {
    throw new BadRequestException(dbError.detail ?? 'El registro ya existe.');
  }

  logger.error(error);
  throw new InternalServerErrorException(
    'Error inesperado. Revisa los logs del servidor.',
  );
}
