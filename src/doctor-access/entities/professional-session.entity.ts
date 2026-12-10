import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Professional } from '../../professionals/entities/professional.entity';

/**
 * La sesión del médico que entró con su PIN (SPEC-14; monolito:
 * `AccesoProfesional`). No vence por tiempo: se cierra al salir, al entrar en
 * otro equipo, al cambiarle el PIN o por 3 horas sin uso.
 */
@Entity('professional_sessions')
@Index(['professionalId'])
export class ProfessionalSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @Column('uuid')
  professionalId: string;

  @ManyToOne(() => Professional, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'professionalId' })
  professional?: Professional;

  /** SHA-256 del token: el token solo lo tiene el médico. */
  @Index({ unique: true })
  @Column('text')
  tokenHash: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column('timestamptz', { nullable: true })
  revokedAt: Date | null;

  /** Lo último que HIZO el médico (no las recargas solas de la pantalla). */
  @Column('timestamptz')
  lastActivityAt: Date;
}
