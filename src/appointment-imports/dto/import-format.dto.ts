import { BadRequestException } from '@nestjs/common';
import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
  validateSync,
  ValidationError,
} from 'class-validator';
import { formatProblem } from '../helpers/report-format';
import {
  DateOrder,
  FORMAT_FIELDS,
  NameOrder,
  ReportFormat,
} from '../interfaces/import-format';

const NOT_A_FORMAT =
  'El formato enviado no se entiende. Vuelve a elegir las columnas.';
const TITLE = 'Cada columna se indica con su título (hasta 200 letras).';
const NAME = 'El nombre del formato va de 1 a 60 letras.';

/** Sin espacios de más: "Sede  norte" y "Sede norte" son el mismo formato. */
const tidy = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;

function IsTitle(): PropertyDecorator {
  return (target, key) => {
    // `null` y vacío: ese dato no viene en el archivo.
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string'
        ? value.trim() || undefined
        : (value ?? undefined),
    )(target, key);
    IsOptional()(target, key);
    IsString({ message: TITLE })(target, key);
    MaxLength(200, { message: TITLE })(target, key);
  };
}

class FormatColumnsDto {
  @IsTitle() date?: string;
  @IsTitle() time?: string;
  @IsTitle() professional?: string;
  @IsTitle() patientName?: string;
  @IsTitle() patientFirstName?: string;
  @IsTitle() patientLastName?: string;
  @IsTitle() document?: string;
  @IsTitle() documentType?: string;
  @IsTitle() procedure?: string;
  @IsTitle() cups?: string;
}

class ImportFormatDto {
  @Transform(tidy)
  @IsString({ message: NAME })
  @MinLength(1, { message: NAME })
  @MaxLength(60, { message: NAME })
  name: string;

  @IsObject({ message: NOT_A_FORMAT })
  @ValidateNested()
  @Type(() => FormatColumnsDto)
  columns: FormatColumnsDto;

  @IsEnum(DateOrder, { message: 'El orden de la fecha es DMY, MDY o YMD.' })
  dateOrder: DateOrder;

  @IsEnum(NameOrder, {
    message:
      'El orden del nombre es FIRST_NAME_FIRST (nombres primero) o LAST_NAME_FIRST (apellidos primero).',
  })
  nameOrder: NameOrder;
}

const messagesOf = (errors: ValidationError[]): string[] =>
  errors.flatMap((e) => [
    ...Object.values(e.constraints ?? {}),
    ...messagesOf(e.children ?? []),
  ]);

/**
 * El campo `format` viaja como texto JSON junto al archivo (multipart), así que
 * el ValidationPipe no lo ve: se valida aquí con las mismas reglas. Sin él,
 * undefined.
 */
export function parseFormat(
  raw: unknown,
  /** La vista previa todavía no necesita nombre. */
  defaultName?: string,
): ReportFormat | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  let value: unknown;
  try {
    value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    throw new BadRequestException(NOT_A_FORMAT);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new BadRequestException(NOT_A_FORMAT);
  const given = value as Record<string, unknown>;
  const dto = plainToInstance(ImportFormatDto, {
    ...given,
    ...(defaultName && !given.name ? { name: defaultName } : {}),
  });
  const errors = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  if (errors.length) throw new BadRequestException(messagesOf(errors));
  const columns = Object.fromEntries(
    FORMAT_FIELDS.flatMap((f) => (dto.columns[f] ? [[f, dto.columns[f]]] : [])),
  );
  const format: ReportFormat = {
    name: dto.name,
    columns,
    dateOrder: dto.dateOrder,
    nameOrder: dto.nameOrder,
  };
  const problem = formatProblem(format);
  if (problem) throw new BadRequestException(problem);
  return format;
}
