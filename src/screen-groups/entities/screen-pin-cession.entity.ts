import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { ScreenPin } from '../../screens/entities/screen-pin.entity';
import { ScreenGroup } from './screen-group.entity';

/**
 * El PIN GENERAL que pasó a un grupo (SPEC-21 D1; monolito:
 * `PinGeneralCedido`). El grupo guarda la misma huella; esta fila dice que ese
 * PIN general ya no muestra todo. Un PIN general se cede una sola vez.
 */
@Entity('screen_pin_cessions')
@Index(['groupId'])
export class ScreenPinCession {
  @PrimaryColumn('uuid')
  pinId: string;

  @ManyToOne(() => ScreenPin, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'pinId' })
  pin?: ScreenPin;

  @Column('uuid')
  groupId: string;

  @ManyToOne(() => ScreenGroup, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'groupId' })
  group?: ScreenGroup;

  @Column('uuid', { nullable: true })
  cededBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
