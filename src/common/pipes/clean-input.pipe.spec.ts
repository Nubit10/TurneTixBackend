import { BadRequestException, Type as NestType } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { CleanInputPipe, hasNulCharacter } from './clean-input.pipe';

class Inner {
  @IsOptional()
  @IsString()
  note?: string;
}
class CreateThingDto {
  @IsString()
  name: string;
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
  @IsOptional()
  @IsString()
  phone?: string | null;
  @IsOptional()
  @ValidateNested()
  @Type(() => Inner)
  inner?: Inner;
}
class UpdateThingDto extends CreateThingDto {}

const pipe = new CleanInputPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const body = (value: unknown, metatype: NestType<unknown> = CreateThingDto) =>
  pipe.transform(value, { type: 'body', metatype });

describe('la entrada limpia (SPEC-57)', () => {
  it('el carácter nulo se rechaza en el cuerpo, la dirección y los filtros', async () => {
    await expect(body({ name: 'a\0b' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      pipe.transform('a\0', { type: 'param', metatype: String }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      pipe.transform({ q: '\0' }, { type: 'query', metatype: Object }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(hasNulCharacter({ a: [{ 'b\0': 1 }] })).toBe(true);
    expect(hasNulCharacter({ a: ['ñandú 🙂'] })).toBe(false);
  });

  it('null donde no cabe: al crear es como no mandarlo, también por dentro', async () => {
    const dto = (await body({
      name: 'x',
      isActive: null,
      phone: null,
      inner: { note: null },
    })) as Record<string, unknown>;
    expect('isActive' in dto).toBe(false);
    expect(dto.phone).toBeNull();
    expect(dto.inner).toEqual({});
  });

  it('al cambiar, un 400 que dice el campo; el que admite null pasa', async () => {
    await expect(
      body({ name: 'x', isActive: null }, UpdateThingDto),
    ).rejects.toThrow('El campo isActive no puede quedar vacío.');
    await expect(
      body({ name: 'x', phone: null }, UpdateThingDto),
    ).resolves.toMatchObject({ phone: null });
  });
});
