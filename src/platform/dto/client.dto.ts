import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDefined,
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

  @ApiPropertyOptional({
    example: '2027-01-30',
    nullable: true,
    description:
      'Hasta cuándo es gratis (SPEC-64). Null: sin periodo gratuito. Solo antes del primer pago.',
  })
  @ValidateIf(nullable)
  @Matches(DATE_FORMAT, DATE)
  trialEndsOn?: string | null;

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

  @ApiPropertyOptional({
    example: 0,
    description: 'Televisores además de los que incluye el plan.',
  })
  @IsOptional()
  @IsInt({ message: 'Los televisores adicionales deben ser un número entero.' })
  @Min(0, { message: 'Los televisores adicionales no pueden ser negativos.' })
  @Max(99, { message: 'El máximo es de 99 televisores adicionales.' })
  extraScreens?: number;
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
    description:
      'Su administrador, si es una persona nueva. Sin él ni `adminIds`, alguien debe llevar todas las sedes.',
  })
  @IsOptional()
  @IsObject({ message: 'Los datos del administrador no son válidos.' })
  @ValidateNested()
  @Type(() => BusinessAdminDto)
  admin?: BusinessAdminDto;

  @ApiPropertyOptional({
    type: [String],
    description: 'Administradores de ese cliente que también llevarán la sede.',
  })
  @IsOptional()
  @IsArray({ message: 'Los administradores deben ser una lista.' })
  @ArrayMaxSize(20, { message: 'Hasta 20 administradores por sede.' })
  @ArrayUnique({ message: 'Hay un administrador repetido.' })
  @IsUUID('all', {
    each: true,
    message: 'Un administrador elegido no es válido.',
  })
  adminIds?: string[];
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

/** Una sede de un cliente nuevo: quién la administra va en `admins`. */
export class ClientSiteDto extends OmitType(CreateSiteDto, [
  'admin',
  'adminIds',
] as const) {}

/** Entra con su propio usuario y contraseña (SPEC-65, regla 23). */
export class ClientAdminDto extends BusinessAdminDto {
  @ApiPropertyOptional({
    description: 'Todas las sedes, también las que se abran después.',
  })
  @IsOptional()
  @IsBoolean({ message: 'Indica si administra todas las sedes.' })
  allSites?: boolean;

  @ApiPropertyOptional({
    type: [Number],
    example: [0, 1],
    description: 'O cuáles: posiciones de `sites`.',
  })
  @IsOptional()
  @IsArray({ message: 'Las sedes que administra deben ser una lista.' })
  @ArrayMaxSize(20, { message: 'Hasta 20 sedes por administrador.' })
  @ArrayUnique({ message: 'Hay una sede repetida.' })
  @IsInt({ each: true, message: 'Una de las sedes elegidas no es válida.' })
  @Min(0, { each: true, message: 'Una de las sedes elegidas no es válida.' })
  sites?: number[];
}

export class CreateClientDto extends ClientDataDto {
  @ApiProperty({
    type: [ClientSiteDto],
    description: 'La primera es la principal.',
  })
  @IsArray({ message: 'Faltan las sedes.' })
  @ArrayMinSize(1, { message: 'Agrega al menos una sede.' })
  @ArrayMaxSize(20, { message: 'Hasta 20 sedes a la vez.' })
  @ValidateNested({ each: true })
  @Type(() => ClientSiteDto)
  sites: ClientSiteDto[];

  @ApiProperty({
    type: BusinessAdminDto,
    description: 'La cuenta del dueño. No administra ninguna sede.',
  })
  @IsDefined({ message: 'Faltan los datos del dueño.' })
  @IsObject({ message: 'Los datos del dueño no son válidos.' })
  @ValidateNested()
  @Type(() => BusinessAdminDto)
  owner: BusinessAdminDto;

  @ApiProperty({
    type: [ClientAdminDto],
    description: 'Quién administra cada sede.',
  })
  @IsArray({ message: 'Faltan los administradores.' })
  @ArrayMinSize(1, { message: 'Agrega al menos un administrador.' })
  @ArrayMaxSize(20, { message: 'Hasta 20 administradores a la vez.' })
  @ValidateNested({ each: true })
  @Type(() => ClientAdminDto)
  admins: ClientAdminDto[];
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
