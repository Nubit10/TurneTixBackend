import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  IsObject,
  ValidateNested,
} from 'class-validator';
import { DATE_FORMAT } from '../../appointments/helpers/local-time';
import { STRICT_TIME } from '../../settings/helpers/shifts';
import { QueueMode } from '../../services/interfaces/queue-mode';
import { Shift } from '../../professionals/interfaces/shift';

/** Lotes: máximo 500 elementos (regla 8). */
export const MAX_BATCH = 500;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;
const KEY = /^[A-Za-z0-9._:\-/ ]{1,80}$/;
const KEY_MESSAGE =
  'La clave externa admite letras, números, espacios y . _ : - / (1 a 80).';

export class PatientDto {
  @ApiProperty({ example: '1067890123' })
  @Transform(trim)
  @IsString({ message: 'Indica el documento del paciente.' })
  @MinLength(4, {
    message: 'El documento tiene que tener al menos 4 caracteres.',
  })
  @MaxLength(20, {
    message: 'El documento puede tener como mucho 20 caracteres.',
  })
  document: string;

  @ApiPropertyOptional({ example: 'CC' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5, {
    message: 'El tipo de documento puede tener como mucho 5 letras.',
  })
  documentType?: string;

  @ApiProperty({ example: 'Ana Pérez' })
  @Transform(trim)
  @IsString({ message: 'Indica el nombre del paciente.' })
  @MinLength(3, { message: 'Indica el nombre del paciente.' })
  @MaxLength(80, { message: 'El nombre no puede pasar de 80 caracteres.' })
  name: string;
}

/** El cuerpo de una cita (comando `appointment.upsert`, ruta 6). */
export class AppointmentBodyDto {
  @ApiProperty({ type: PatientDto })
  @IsObject({ message: 'Faltan los datos del paciente (patient).' })
  @ValidateNested()
  @Type(() => PatientDto)
  patient: PatientDto;

  @ApiPropertyOptional({
    example: 'MED-0042',
    description: 'Clave externa del profesional (o professionalId).',
  })
  @IsOptional()
  @Transform(trim)
  @Matches(KEY, { message: KEY_MESSAGE })
  professionalKey?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'professionalId no es un id válido.' })
  professionalId?: string;

  @ApiPropertyOptional({
    example: 'CE',
    description: 'Si falta, el servicio del profesional.',
  })
  @IsOptional()
  @Transform(trim)
  @Matches(KEY, { message: KEY_MESSAGE })
  serviceKey?: string;

  @ApiProperty({ example: '2026-12-11', description: 'Día local del negocio.' })
  @IsString({ message: 'La fecha va como AAAA-MM-DD.' })
  @Matches(DATE_FORMAT, { message: 'La fecha va como AAAA-MM-DD.' })
  date: string;

  @ApiProperty({
    example: '09:20',
    description: 'Hora local del negocio (HH:MM, 24 h).',
  })
  @IsString({ message: 'La hora va como HH:MM (24 horas).' })
  @Matches(STRICT_TIME, { message: 'La hora va como HH:MM (24 horas).' })
  time: string;

  @ApiPropertyOptional({ example: 'Consulta medicina general' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  procedure?: string;

  @ApiPropertyOptional({ example: '890201' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(20)
  cups?: string;

  @ApiPropertyOptional({
    enum: ['SCHEDULED', 'CANCELLED'],
    default: 'SCHEDULED',
  })
  @IsOptional()
  @IsIn(['SCHEDULED', 'CANCELLED'], {
    message: 'status va como SCHEDULED o CANCELLED.',
  })
  status?: 'SCHEDULED' | 'CANCELLED';

  @ApiPropertyOptional({ description: 'Motivo, si status = CANCELLED.' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  cancelReason?: string;
}

export class ExternalIdDto {
  @ApiProperty({ example: 'A-991' })
  @Transform(trim)
  @Matches(KEY, {
    message:
      'El externalId admite letras, números, espacios y . _ : - / (1 a 80).',
  })
  externalId: string;
}

export class AppointmentUpsertDto extends AppointmentBodyDto {
  @ApiProperty({ example: 'A-991' })
  @Transform(trim)
  @Matches(KEY, {
    message:
      'El externalId admite letras, números, espacios y . _ : - / (1 a 80).',
  })
  externalId: string;
}

export class AppointmentBatchDto {
  @ApiProperty({ type: [AppointmentUpsertDto] })
  @IsArray({ message: 'appointments tiene que ser una lista.' })
  @ArrayMaxSize(MAX_BATCH, {
    message: `Como mucho ${MAX_BATCH} citas por petición.`,
  })
  appointments: unknown[];
}

export class ReplaceDayDto extends AppointmentBatchDto {
  @ApiProperty({ example: '2026-12-11' })
  @IsString({ message: 'La fecha va como AAAA-MM-DD.' })
  @Matches(DATE_FORMAT, { message: 'La fecha va como AAAA-MM-DD.' })
  date: string;
}

export class CancelDto extends ExternalIdDto {
  @ApiPropertyOptional({ example: 'El paciente llamó a cancelar' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200, {
    message: 'El motivo puede tener como mucho 200 caracteres.',
  })
  reason?: string;
}

export class ServiceUpsertDto {
  @ApiProperty({ example: 'CE' })
  @Transform(trim)
  @Matches(KEY, { message: KEY_MESSAGE })
  key: string;

  @ApiProperty({ example: 'Consulta externa' })
  @IsString({ message: 'El nombre debe ser texto.' })
  name: string;

  @ApiProperty({ enum: QueueMode })
  @IsEnum(QueueMode, { message: 'queueMode va como SHARED o BY_PROFESSIONAL.' })
  queueMode: QueueMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'isActive tiene que ser verdadero o falso.' })
  isActive?: boolean;
}

export class ProfessionalUpsertDto {
  @ApiProperty({ example: 'MED-0042' })
  @Transform(trim)
  @Matches(KEY, { message: KEY_MESSAGE })
  key: string;

  @ApiProperty({ example: 'Ana Pérez' })
  @IsString({ message: 'El nombre debe ser texto.' })
  name: string;

  @ApiProperty({ example: 'CE' })
  @Transform(trim)
  @Matches(KEY, { message: KEY_MESSAGE })
  serviceKey: string;

  @ApiPropertyOptional({ enum: Shift, default: Shift.FULL_DAY })
  @IsOptional()
  @IsEnum(Shift, { message: 'shift va como MORNING, AFTERNOON o FULL_DAY.' })
  shift?: Shift;

  @ApiPropertyOptional({
    example: 'CONS-03',
    description: 'Su consultorio habitual, por clave.',
  })
  @IsOptional()
  @Transform(trim)
  @Matches(KEY, { message: KEY_MESSAGE })
  officeKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'isActive tiene que ser verdadero o falso.' })
  isActive?: boolean;
}

export class OfficeUpsertDto {
  @ApiProperty({ example: 'CONS-03' })
  @Transform(trim)
  @Matches(KEY, { message: KEY_MESSAGE })
  key: string;

  @ApiProperty({ example: 'CONS 03' })
  @IsString({ message: 'El nombre debe ser texto.' })
  name: string;

  @ApiPropertyOptional({ example: 'CE' })
  @IsOptional()
  @Transform(trim)
  @Matches(KEY, { message: KEY_MESSAGE })
  serviceKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'isActive tiene que ser verdadero o falso.' })
  isActive?: boolean;
}

export class WalkInDto {
  @ApiProperty({ example: 'ADM' })
  @Transform(trim)
  @Matches(KEY, { message: KEY_MESSAGE })
  serviceKey: string;

  /** SPEC-42: a la persona se la llama por su nombre. */
  @ApiProperty({ example: 'Ana' })
  @IsString({ message: 'Escribe el nombre.' })
  firstName: string;

  @ApiProperty({ example: 'Pérez' })
  @IsString({ message: 'Escribe el apellido.' })
  lastName: string;
}

export class ListAppointmentsQueryDto {
  @ApiPropertyOptional({ example: '2026-12-11' })
  @IsOptional()
  @Matches(DATE_FORMAT, { message: 'La fecha va como AAAA-MM-DD.' })
  date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DATE_FORMAT, { message: 'La fecha va como AAAA-MM-DD.' })
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DATE_FORMAT, { message: 'La fecha va como AAAA-MM-DD.' })
  to?: string;

  @ApiPropertyOptional({
    enum: ['SCHEDULED', 'ARRIVED', 'ATTENDED', 'CANCELLED'],
  })
  @IsOptional()
  @IsIn(['SCHEDULED', 'ARRIVED', 'ATTENDED', 'CANCELLED'], {
    message: 'Estado no válido.',
  })
  status?: string;

  @ApiPropertyOptional({ default: 100, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit tiene que ser un número entero.' })
  @Min(1)
  @Max(500)
  limit?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'offset tiene que ser un número entero.' })
  @Min(0)
  @Max(1_000_000)
  offset?: number;
}

export class TicketsQueryDto {
  @ApiPropertyOptional({
    example: '2026-12-11',
    description: 'Por defecto, hoy.',
  })
  @IsOptional()
  @Matches(DATE_FORMAT, { message: 'La fecha va como AAAA-MM-DD.' })
  date?: string;
}

export class EventsQueryDto {
  @ApiPropertyOptional({
    example: 'evt_01JF0000000000000000000000',
    description: 'Trae los eventos DESPUÉS de este. Sin él: los últimos.',
  })
  @IsOptional()
  @IsString()
  after?: string;

  @ApiPropertyOptional({ default: 100, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit tiene que ser un número entero.' })
  @Min(1)
  @Max(500)
  limit?: number;
}
