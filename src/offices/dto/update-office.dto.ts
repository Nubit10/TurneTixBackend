import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { CreateOfficeDto } from './create-office.dto';

export class UpdateOfficeDto extends PartialType(CreateOfficeDto) {
  @ApiPropertyOptional({
    nullable: true,
    description: 'Número en pantalla a mano (1–999); null lo quita.',
  })
  @IsOptional()
  @IsInt({ message: 'El número debe ser un entero.' })
  @Min(1, { message: 'El número va de 1 a 999.' })
  @Max(999, { message: 'El número va de 1 a 999.' })
  number?: number | null;
}
