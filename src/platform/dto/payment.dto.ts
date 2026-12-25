import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { DATE_FORMAT } from '../../appointments/helpers/local-time';
import { PaginationDto } from '../../common/dtos/pagination.dto';
import { PaymentConcept, PaymentTiming } from '../interfaces/billing';
import { MAX_PRICE } from './plan.dto';

const DATE = { message: 'La fecha debe tener el formato AAAA-MM-DD.' };

export class CreatePaymentDto {
  @ApiPropertyOptional({ enum: PaymentConcept })
  @IsOptional()
  @IsEnum(PaymentConcept, { message: 'El concepto del pago no es válido.' })
  concept?: PaymentConcept;

  @ApiProperty({ example: 400000 })
  @IsInt({ message: 'El valor debe ser un número entero en pesos.' })
  @Min(1, { message: 'Escribe el valor del pago.' })
  @Max(MAX_PRICE, { message: 'El valor es demasiado alto. Revisa los ceros.' })
  amount: number;

  @ApiPropertyOptional({ description: 'Meses de servicio que cubre.' })
  @IsOptional()
  @IsInt({ message: 'Los meses deben ser un número entero.' })
  @Min(1, { message: 'El pago cubre al menos un mes.' })
  @Max(36, { message: 'Un pago cubre hasta 36 meses.' })
  months?: number;

  @ApiProperty({ example: '2027-01-15' })
  @Matches(DATE_FORMAT, DATE)
  paidOn: string;

  @ApiPropertyOptional({ example: 'Transferencia' })
  @IsOptional()
  @IsString({ message: 'El medio de pago debe ser texto.' })
  @MaxLength(40, { message: 'El medio de pago no puede superar 40 letras.' })
  method?: string;

  @ApiPropertyOptional({ example: 'FE-120' })
  @IsOptional()
  @IsString({ message: 'La factura debe ser texto.' })
  @MaxLength(60, { message: 'La factura no puede superar 60 letras.' })
  reference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'La nota debe ser texto.' })
  @MaxLength(500, { message: 'La nota no puede superar 500 letras.' })
  note?: string;
}

export class VoidPaymentDto {
  @ApiProperty()
  @IsString({ message: 'El motivo debe ser texto.' })
  @MinLength(3, { message: 'Escribe por qué se anula.' })
  @MaxLength(200, { message: 'El motivo no puede superar 200 letras.' })
  reason: string;
}

export class ListPaymentsDto extends PaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all', { message: 'El cliente elegido no es válido.' })
  clientId?: string;

  @ApiPropertyOptional({ example: '2027-01-01' })
  @IsOptional()
  @Matches(DATE_FORMAT, DATE)
  from?: string;

  @ApiPropertyOptional({ example: '2027-01-31' })
  @IsOptional()
  @Matches(DATE_FORMAT, DATE)
  to?: string;

  @ApiPropertyOptional({ enum: PaymentTiming })
  @IsOptional()
  @IsEnum(PaymentTiming, { message: 'Ese filtro no es válido.' })
  timing?: PaymentTiming;
}
