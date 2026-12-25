import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/** Mil millones: por encima es un cero de más. */
export const MAX_PRICE = 1_000_000_000;
const PRICE = { message: 'El precio debe ser un número entero en pesos.' };
const PRICE_MIN = { message: 'El precio no puede ser negativo.' };
const PRICE_MAX = { message: 'El precio es demasiado alto. Revisa los ceros.' };

export class CreatePlanDto {
  @ApiProperty({ example: 'Esencial' })
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(3, { message: 'El nombre debe tener al menos 3 caracteres.' })
  @MaxLength(40, { message: 'El nombre no puede superar 40 caracteres.' })
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'La descripción debe ser texto.' })
  @MaxLength(200, { message: 'La descripción no puede superar 200 letras.' })
  description?: string;

  @ApiProperty()
  @IsBoolean({ message: 'Indica si el plan incluye integración.' })
  integration: boolean;

  @ApiProperty({ example: 400000 })
  @IsInt(PRICE)
  @Min(0, PRICE_MIN)
  @Max(MAX_PRICE, PRICE_MAX)
  monthlyPrice: number;

  @ApiProperty({ example: 50000 })
  @IsInt(PRICE)
  @Min(0, PRICE_MIN)
  @Max(MAX_PRICE, PRICE_MAX)
  extraScreenPrice: number;

  @ApiProperty({ example: 3 })
  @IsInt({ message: 'El máximo de televisores debe ser un número entero.' })
  @Min(1, { message: 'El plan debe tener al menos un televisor.' })
  @Max(100, { message: 'El máximo es de 100 televisores.' })
  maxScreens: number;

  @ApiProperty({ example: 200000 })
  @IsInt(PRICE)
  @Min(0, PRICE_MIN)
  @Max(MAX_PRICE, PRICE_MAX)
  extraSitePrice: number;

  @ApiPropertyOptional({ example: 500000 })
  @IsOptional()
  @IsInt(PRICE)
  @Min(0, PRICE_MIN)
  @Max(MAX_PRICE, PRICE_MAX)
  setupPrice?: number;

  @ApiPropertyOptional({ example: 250000 })
  @IsOptional()
  @IsInt(PRICE)
  @Min(0, PRICE_MIN)
  @Max(MAX_PRICE, PRICE_MAX)
  siteSetupPrice?: number;

  @ApiPropertyOptional({ example: 60000, description: '0: incluida.' })
  @IsOptional()
  @IsInt(PRICE)
  @Min(0, PRICE_MIN)
  @Max(MAX_PRICE, PRICE_MAX)
  adsPrice?: number;

  @ApiPropertyOptional({ example: 300000 })
  @IsOptional()
  @IsInt(PRICE)
  @Min(0, PRICE_MIN)
  @Max(MAX_PRICE, PRICE_MAX)
  minimumMonthlyPrice?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray({ message: 'Lo que incluye el plan debe ser una lista.' })
  @ArrayMaxSize(12, { message: 'El plan admite hasta 12 puntos.' })
  @IsString({ each: true, message: 'Cada punto del plan debe ser texto.' })
  @MaxLength(140, {
    each: true,
    message: 'Cada punto del plan admite hasta 140 letras.',
  })
  features?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'El estado debe ser verdadero o falso.' })
  isActive?: boolean;
}

export class UpdatePlanDto extends PartialType(CreatePlanDto) {}

const PERCENT = { message: 'El descuento debe ser un número entero.' };
const PERCENT_MAX = { message: 'El descuento no puede pasar del 50 %.' };
const DAYS = { message: 'Los días de plazo deben ser un número entero.' };
const DAYS_MAX = { message: 'El plazo no puede pasar de 180 días.' };

export class BillingSettingsDto {
  @ApiProperty({ example: 3 })
  @IsInt(PERCENT)
  @Min(0, { message: 'El descuento no puede ser negativo.' })
  @Max(50, PERCENT_MAX)
  quarterlyDiscount: number;

  @ApiProperty({ example: 6 })
  @IsInt(PERCENT)
  @Min(0, { message: 'El descuento no puede ser negativo.' })
  @Max(50, PERCENT_MAX)
  semiannualDiscount: number;

  @ApiProperty({ example: 10 })
  @IsInt(PERCENT)
  @Min(0, { message: 'El descuento no puede ser negativo.' })
  @Max(50, PERCENT_MAX)
  annualDiscount: number;

  @ApiProperty({ example: 15 })
  @IsInt(DAYS)
  @Min(0, { message: 'El plazo no puede ser negativo.' })
  @Max(180, DAYS_MAX)
  privateGraceDays: number;

  @ApiProperty({ example: 60 })
  @IsInt(DAYS)
  @Min(0, { message: 'El plazo no puede ser negativo.' })
  @Max(180, DAYS_MAX)
  publicGraceDays: number;
}
