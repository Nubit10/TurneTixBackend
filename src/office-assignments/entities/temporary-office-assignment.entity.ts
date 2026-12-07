import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';
import { Office } from '../../offices/entities/office.entity';
import { Professional } from '../../professionals/entities/professional.entity';

/**
 * Un médico en otro consultorio por unos días (monolito:
 * `AsignacionTemporalConsultorio`). Manda sobre su habitual mientras está
 * vigente; no se borra: se cancela o se recorta.
 */
@Entity('temporary_office_assignments')
@Index(['businessId', 'startDate', 'endDate'])
@Index(['businessId', 'professionalId'])
export class TemporaryOfficeAssignment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  @Column('uuid')
  professionalId: string;

  @ManyToOne(() => Professional, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'professionalId' })
  professional?: Professional;

  @Column('uuid')
  officeId: string;

  @ManyToOne(() => Office, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'officeId' })
  office?: Office;

  /** Día local del negocio, AAAA-MM-DD, inclusive. */
  @Column('text')
  startDate: string;

  /** Inclusive. Se recorta a ayer al cancelar uno ya empezado. */
  @Column('text')
  endDate: string;

  @Column('text', { nullable: true })
  reason: string | null;

  @Column('uuid')
  createdBy: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column('timestamptz', { nullable: true })
  cancelledAt: Date | null;

  @Column('uuid', { nullable: true })
  cancelledBy: string | null;
}
