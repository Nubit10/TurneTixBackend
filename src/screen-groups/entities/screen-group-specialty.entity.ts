import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Specialty } from '../../specialties/entities/specialty.entity';
import { ScreenGroup } from './screen-group.entity';

/** Una especialidad que cubre un grupo. RESTRICT: no se borra mientras la cubra. */
@Entity('screen_group_specialties')
@Index(['specialtyId'])
export class ScreenGroupSpecialty {
  @PrimaryColumn('uuid')
  groupId: string;

  @PrimaryColumn('uuid')
  specialtyId: string;

  @ManyToOne(() => ScreenGroup, (g) => g.specialties, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'groupId' })
  group?: ScreenGroup;

  @ManyToOne(() => Specialty, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'specialtyId' })
  specialty?: Specialty;
}
