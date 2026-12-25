import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { BusinessAdminDto } from '../../businesses/dto/create-business.dto';
import { DATE_FORMAT } from '../../appointments/helpers/local-time';
import { BillingPeriod, ClientKind, ClientStatus } from '../interfaces/billing';
import { MAX_PRICE } from './plan.dto';

const DATE = { message: 'La fecha debe tener el formato AAAA-MM-DD.' };
const nullable = (_: unknown, value: unknown) =>
  value !== null && value !== undefined;

/** Los datos del cliente, su plan y su contrato. */
export class ClientDataDto {
  @ApiProperty({ example: 'IPS Salud del Sinú' })
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(3, { message: 'El nombre debe tener al menos 3 caracteres.' })
  @MaxLength(120, { message: 'El nombre no puede superar 120 caracteres.' })
  name: string;

  @ApiPropertyOptional({ example: '900123456-7', nullable: true })
  @ValidateIf(nullable)
  @IsString({ message: 'El NIT debe ser texto.' })
  @Matches(/^[0-9][0-9.]{4,14}(-[0-9])?$|^$/, {
    message: 'El NIT lleva solo números, puntos y el dígito tras un guion.',
  })
  taxId?: string | null;

  @ApiPropertyOptional({ enum: ClientKind })
  @IsOptional()
  @IsEnum(ClientKind, { message: 'Indica si es privada o pública.' })
  kind?: ClientKind;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(nullable)
  @IsString({ message: 'El contacto debe ser texto.' })
  @MaxLength(80, { message: 'El contacto no puede superar 80 caracteres.' })
  contactName?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(nullable)
  @IsString({ message: 'El teléfono debe ser texto.' })
  @MaxLength(30, { message: 'El teléfono no puede superar 30 caracteres.' })
  contactPhone?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(
    (_, value) => value !== null && value !== undefined && value !== '',
  )
  @IsEmail({}, { message: 'El correo no es válido.' })
  @MaxLength(120, { message: 'El correo no puede superar 120 caracteres.' })
  contactEmail?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(nullable)
  @IsUUID('all', { message: 'El plan elegido no es válido.' })
  planId?: string | null;

  @ApiPropertyOptional({ enum: BillingPeriod })
  @IsOptional()
  @IsEnum(BillingPeriod, { message: 'El periodo de pago no es válido.' })
  period?: BillingPeriod;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Null: el precio de lista.',
  })
  @ValidateIf(nullable)
  @IsInt({ message: 'El precio acordado debe ser un número entero en pesos.' })
  @Min(0, { message: 'El precio no puede ser negativo.' })
  @Max(MAX_PRICE, {
    message: 'El precio es demasiado alto. Revisa los ceros.',
  })
  agreedMonthlyPrice?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Indica si tiene publicidad.' })
  hasAds?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(nullable)
  @IsString({ message: 'El contrato debe ser texto.' })
  @MaxLength(60, { message: 'El contrato no puede superar 60 caracteres.' })
  contractNumber?: string | null;

  @ApiPropertyOptional({ example: '2027-01-15', nullable: true })
  @ValidateIf(nullable)
  @Matches(DATE_FORMAT, DATE)
  startsOn?: string | null;

  @ApiPropertyOptional({
    example: '2027-02-15',
    nullable: true,
    description: 'Hasta cuándo está pagado.',
  })
  @ValidateIf(nullable)
  @Matches(DATE_FORMAT, DATE)
  expiresOn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(nullable)
  @IsString({ message: 'Las notas deben ser texto.' })
  @MaxLength(2000, { message: 'Las notas no pueden superar 2000 letras.' })
  notes?: string | null;
}

export class UpdateClientDto extends PartialType(ClientDataDto) {}

export class SiteDataDto {
  @ApiProperty({ example: 'Sede Montería' })
  @IsString({ message: 'El nombre de la sede debe ser texto.' })
  @MinLength(3, { message: 'El nombre de la sede necesita 3 caracteres.' })
  @MaxLength(120, { message: 'El nombre no puede superar 120 caracteres.' })
  name: string;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(nullable)
  @IsString({ message: 'El municipio debe ser texto.' })
  @MaxLength(80, { message: 'El municipio no puede superar 80 caracteres.' })
  city?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf(nullable)
  @IsString({ message: 'El departamento debe ser texto.' })
  @MaxLength(80, { message: 'El departamento no puede superar 80 letras.' })
  department?: string | null;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt({ message: 'Los televisores deben ser un número entero.' })
  @Min(1, { message: 'La sede debe tener al menos un televisor.' })
  @Max(100, { message: 'El máximo es de 100 televisores.' })
  contractedScreens?: number;

  @ApiPropertyOptional({
    description: 'Autoriza pasar del máximo de televisores del plan.',
  })
  @IsOptional()
  @IsBoolean({ message: 'La autorización debe ser verdadera o falsa.' })
  authorizeExtraScreens?: boolean;
}

export class CreateSiteDto extends SiteDataDto {
  @ApiPropertyOptional({
    description:
      'Minúsculas, números y guiones. Sin él, sale del nombre de la sede.',
  })
  @IsOptional()
  @Matches(/^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/, {
    message:
      'El código debe tener entre 3 y 40 caracteres: minúsculas, números y guiones.',
  })
  code?: string;

  @ApiPropertyOptional({
    type: BusinessAdminDto,
    description: 'El administrador de esa sede. Opcional: el dueño ya entra.',
  })
  @IsOptional()
  @IsObject({ message: 'Los datos del administrador no son válidos.' })
  @ValidateNested()
  @Type(() => BusinessAdminDto)
  admin?: BusinessAdminDto;
}

export class UpdateSiteDto extends PartialType(SiteDataDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'El estado debe ser verdadero o falso.' })
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Pasa la sede a otro cliente.' })
  @IsOptional()
  @IsUUID('all', { message: 'El cliente elegido no es válido.' })
  clientId?: string;
}

/** La primera sede, sin administrador aparte: entra el dueño. */
export class FirstSiteDto extends OmitType(CreateSiteDto, ['admin'] as const) {}

export class CreateClientDto extends ClientDataDto {
  @ApiProperty({ type: FirstSiteDto })
  @IsObject({ message: 'Faltan los datos de la primera sede.' })
  @ValidateNested()
  @Type(() => FirstSiteDto)
  site: FirstSiteDto;

  @ApiProperty({
    type: BusinessAdminDto,
    description: 'La cuenta del dueño: administra todas las sedes.',
  })
  @IsObject({ message: 'Falta la cuenta del dueño.' })
  @ValidateNested()
  @Type(() => BusinessAdminDto)
  owner: BusinessAdminDto;
}

export class ListClientsDto {
  @ApiPropertyOptional({ description: 'Nombre, NIT, sede o municipio.' })
  @IsOptional()
  @IsString({ message: 'La búsqueda debe ser texto.' })
  @MaxLength(80, { message: 'La búsqueda es demasiado larga.' })
  q?: string;

  @ApiPropertyOptional({ enum: ClientStatus })
  @IsOptional()
  @IsEnum(ClientStatus, { message: 'El estado no es válido.' })
  status?: ClientStatus;
}
