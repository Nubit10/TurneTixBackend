import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { MediaKind } from '../interfaces/media-kind';

export class ListMediaDto {
  @ApiPropertyOptional({ enum: MediaKind })
  @IsOptional()
  @IsEnum(MediaKind, { message: 'El tipo tiene que ser image o video.' })
  kind?: MediaKind;
}
