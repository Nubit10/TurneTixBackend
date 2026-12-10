import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Program } from '../../programs/entities/program.entity';
import { ScreenGroup } from './screen-group.entity';

/** Un programa que cubre un grupo. RESTRICT: no se borra mientras lo cubra. */
@Entity('screen_group_programs')
@Index(['programId'])
export class ScreenGroupProgram {
  @PrimaryColumn('uuid')
  groupId: string;

  @PrimaryColumn('uuid')
  programId: string;

  @ManyToOne(() => ScreenGroup, (g) => g.programs, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'groupId' })
  group?: ScreenGroup;

  @ManyToOne(() => Program, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'programId' })
  program?: Program;
}
