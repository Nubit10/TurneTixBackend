import {
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';

const BAD_VALUE =
  'Hay un dato con un formato que no se puede guardar. Revísalo y vuelve a intentarlo.';

/**
 * Lo que PostgreSQL rechaza por culpa del dato que llegó, no del servidor
 * (SPEC-57). Sin esto cada fecha imposible o texto con un carácter raro era un
 * 500: un error falso en el registro y un mensaje que no ayuda a nadie.
 *
 * Null si el error es de verdad del servidor.
 */
export function databaseProblem(error: unknown): HttpException | null {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code !== 'string') return null;
  // Clase 22: fecha imposible, número fuera de rango, texto largo, carácter nulo…
  if (/^22[0-9A-Z]{3}$/.test(code)) return new BadRequestException(BAD_VALUE);
  switch (code) {
    case '23502':
      return new BadRequestException('Falta un dato obligatorio.');
    case '23514':
      return new BadRequestException(BAD_VALUE);
    case '23503':
      return new BadRequestException(
        'Ese registro depende de otro que no existe o que todavía se usa.',
      );
    // Dos cambios a la vez, o una consulta que pasó del tiempo máximo.
    case '40001':
    case '40P01':
    case '55P03':
    case '57014':
    case '53300':
      return new ServiceUnavailableException(
        'El servidor está muy ocupado en este momento. Vuelve a intentarlo.',
      );
    default:
      return null;
  }
}
