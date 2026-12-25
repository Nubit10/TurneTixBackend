import {
  ArgumentMetadata,
  BadRequestException,
  ValidationPipe,
} from '@nestjs/common';

const MAX_DEPTH = 12;
export const BAD_CHARACTERS =
  'El texto trae caracteres que no se pueden guardar. Escríbelo de nuevo.';

/**
 * La validación de siempre, más dos huecos que dejaba (SPEC-57):
 *
 * - El carácter nulo (`\0`). PostgreSQL no lo guarda en ningún texto, y llegaba
 *   como un 500 en todas las rutas que reciben texto.
 * - `null` en un campo opcional que no lo admite. `@IsOptional()` lo deja pasar y
 *   reventaba más adentro. Al crear es como no mandarlo; al cambiar algo que ya
 *   existe (`Update…`, `Edit…`) es un 400: ignorarlo diría que se guardó.
 */
export class CleanInputPipe extends ValidationPipe {
  async transform(value: unknown, metadata: ArgumentMetadata) {
    if (metadata.type !== 'custom' && hasNulCharacter(value))
      throw new BadRequestException(BAD_CHARACTERS);
    const result: unknown = await super.transform(value, metadata);
    if (metadata.type === 'body') settleNulls(result);
    return result;
  }
}

export function hasNulCharacter(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return value.includes('\0');
  if (!value || typeof value !== 'object' || depth > MAX_DEPTH) return false;
  if (Buffer.isBuffer(value)) return false;
  return Object.entries(value).some(
    ([key, inner]) => key.includes('\0') || hasNulCharacter(inner, depth + 1),
  );
}

/** Con `string | null`, TypeScript deja `Object` como tipo del campo. */
const admitsNull = (type: unknown) => type === undefined || type === Object;

function settleNulls(value: unknown, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > MAX_DEPTH) return;
  if (Array.isArray(value)) {
    for (const inner of value) settleNulls(inner, depth + 1);
    return;
  }
  const dto = value.constructor;
  if (!dto || dto === Object || dto === Date) return;
  const isChange = /^(Update|Edit)/.test(dto.name);
  const fields = value as Record<string, unknown>;
  for (const [key, inner] of Object.entries(fields)) {
    if (inner !== null) {
      settleNulls(inner, depth + 1);
      continue;
    }
    const type: unknown = Reflect.getMetadata(
      'design:type',
      dto.prototype as object,
      key,
    );
    if (admitsNull(type)) continue;
    if (isChange)
      throw new BadRequestException(`El campo ${key} no puede quedar vacío.`);
    delete fields[key];
  }
}
