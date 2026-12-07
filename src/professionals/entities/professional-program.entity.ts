import {
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Program } from '../../programs/entities/program.entity';
import { Professional } from './professional.entity';

/** RESTRICT: un programa con médicos no se borra. */
export const PROFESSIONAL_PROGRAM_FK = 'professional_programs_program_fk';

/**
 * Qué programas atiende cada médico (monolito: `ProfesionalPrograma`). El
 * programa es del MÉDICO, no del consultorio. Sin filas = consulta general.
 */
@Entity('professional_programs')
@Index(['programId'])
export class ProfessionalProgram {
  @PrimaryColumn('uuid')
  professionalId: string;

  @PrimaryColumn('uuid')
  programId: string;

  @ManyToOne(() => Professional, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'professionalId' })
  professional?: Professional;

  @ManyToOne(() => Program, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'programId',
    foreignKeyConstraintName: PROFESSIONAL_PROGRAM_FK,
  })
  program?: Program;

  /** La fecha real de la asignación: volver a guardar no la reescribe. */
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
