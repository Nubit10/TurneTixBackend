import { Transform } from 'class-transformer';
import { IsEnum, IsString, MaxLength, MinLength } from 'class-validator';
import { SUPPORT_LIMITS } from '../helpers/support-files';
import { SupportTopic } from '../interfaces/support-topic';

export class CreateSupportTicketDto {
  @IsEnum(SupportTopic, { message: 'Elige de qué trata el ticket.' })
  topic: SupportTopic;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Escribe qué está pasando.' })
  @MinLength(1, { message: 'Escribe qué está pasando.' })
  @MaxLength(SUPPORT_LIMITS.textLength, {
    message: `El mensaje puede tener hasta ${SUPPORT_LIMITS.textLength} caracteres.`,
  })
  text: string;
}
