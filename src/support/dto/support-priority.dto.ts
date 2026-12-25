import { IsBoolean } from 'class-validator';

export class SupportPriorityDto {
  @IsBoolean({ message: 'La prioridad debe ser verdadera o falsa.' })
  isPriority: boolean;
}
