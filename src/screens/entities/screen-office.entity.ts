import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Office } from '../../offices/entities/office.entity';
import { Screen } from './screen.entity';

/** Un consultorio elegido para un televisor con `show = offices` (SPEC-38). */
@Entity('screen_offices')
export class ScreenOffice {
  @PrimaryColumn('uuid')
  screenId: string;

  @PrimaryColumn('uuid')
  officeId: string;

  @ManyToOne(() => Screen, (s) => s.offices, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'screenId' })
  screen?: Screen;

  @ManyToOne(() => Office, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'officeId' })
  office?: Office;
}
