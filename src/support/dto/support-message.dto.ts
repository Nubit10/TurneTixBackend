import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { SUPPORT_LIMITS } from '../helpers/support-files';

export class SupportMessageDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'El mensaje debe ser texto.' })
  @MaxLength(SUPPORT_LIMITS.textLength, {
    message: `El mensaje puede tener hasta ${SUPPORT_LIMITS.textLength} caracteres.`,
  })
  text?: string;
}
