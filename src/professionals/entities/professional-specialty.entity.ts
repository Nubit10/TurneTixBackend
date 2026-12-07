import {
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Specialty } from '../../specialties/entities/specialty.entity';
import { Professional } from './professional.entity';

/** RESTRICT: una especialidad con médicos no se borra. */
export const PROFESSIONAL_SPECIALTY_FK =
  'professional_specialties_specialty_fk';

/** Qué especialidades tiene cada médico (monolito: `ProfesionalEspecialidad`). */
@Entity('professional_specialties')
@Index(['specialtyId'])
export class ProfessionalSpecialty {
  @PrimaryColumn('uuid')
  professionalId: string;

  @PrimaryColumn('uuid')
  specialtyId: string;

  @ManyToOne(() => Professional, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'professionalId' })
  professional?: Professional;

  @ManyToOne(() => Specialty, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'specialtyId',
    foreignKeyConstraintName: PROFESSIONAL_SPECIALTY_FK,
  })
  specialty?: Specialty;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
