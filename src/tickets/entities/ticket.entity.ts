import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Appointment } from '../../appointments/entities/appointment.entity';
import { Office } from '../../offices/entities/office.entity';
import { Professional } from '../../professionals/entities/professional.entity';
import { Service } from '../../services/entities/service.entity';
import { TicketStatus } from '../interfaces/ticket-status';

/** El código no se repite en el día de un negocio. */
export const TICKET_CODE_OF_DAY = 'tickets_business_date_code_unique';

/**
 * El turno de un paciente (monolito: `Turno`). Nace al registrar su llegada
 * (SPEC-13); llamarlo y cerrarlo, SPEC-15.
 */
@Entity('tickets')
@Index(TICKET_CODE_OF_DAY, ['businessId', 'date', 'code'], { unique: true })
@Index(['businessId', 'date', 'status'])
@Index(['businessId', 'date', 'professionalId', 'status'])
@Index(['appointmentId'])
export class Ticket {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  /** `PREFIJO-001`: reinicia cada día. */
  @Column('varchar', { length: 16 })
  code: string;

  @Column('uuid')
  serviceId: string;

  @ManyToOne(() => Service, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'serviceId' })
  service?: Service;

  @Column({ type: 'enum', enum: TicketStatus, default: TicketStatus.WAITING })
  status: TicketStatus;

  /** AAAA-MM-DD en la zona del negocio: el día de la cita. */
  @Column('varchar', { length: 10 })
  date: string;

  /** Hora de admisión: la misma que entra en `queueKey`. */
  @Column('timestamptz')
  arrivedAt: Date;

  /** Puesto en la fila, fijado UNA vez al llegar (`queueKeyOnArrival`). */
  @Column('timestamptz', { nullable: true })
  queueKey: Date | null;

  @Column('uuid', { nullable: true })
  appointmentId: string | null;

  @ManyToOne(() => Appointment, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'appointmentId' })
  appointment?: Appointment | null;

  @Column('uuid', { nullable: true })
  professionalId: string | null;

  @ManyToOne(() => Professional, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'professionalId' })
  professional?: Professional | null;

  /** La hora de la cita, copiada al llegar. */
  @Column('timestamptz', { nullable: true })
  appointmentAt: Date | null;

  /** Solo para pantallas con sesión; a la pública no viaja. */
  @Column('text', { nullable: true })
  patientName: string | null;

  // --- Llamado y cierre (SPEC-15): al llegar nacen vacíos ---

  /** El consultorio desde el que lo llamaron. */
  @Column('uuid', { nullable: true })
  officeId: string | null;

  @ManyToOne(() => Office, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'officeId' })
  office?: Office | null;

  @Column('uuid', { nullable: true })
  calledBy: string | null;

  /** El ÚLTIMO llamado: se pisa al repetir. */
  @Column('timestamptz', { nullable: true })
  calledAt: Date | null;

  /** El PRIMER llamado: la espera se mide contra este. */
  @Column('timestamptz', { nullable: true })
  firstCalledAt: Date | null;

  @Column('timestamptz', { nullable: true })
  servedAt: Date | null;

  @Column('int', { default: 0 })
  timesCalled: number;

  @Column('text', { nullable: true })
  closedBy: string | null;

  @Column('timestamptz', { nullable: true })
  closedAt: Date | null;

  @Column('boolean', { default: false })
  autoClosed: boolean;

  // --- Volver a llamar (SPEC-15): el cierre que tenía antes; rastro ---

  /** `ABSENT`, `AUTO_CLOSED` o `ATTENDED_MANUAL` (monolito `origenRellamado`). */
  @Column('varchar', { length: 20, nullable: true })
  recallOrigin: string | null;

  @Column('timestamptz', { nullable: true })
  previousClosedAt: Date | null;

  @Column('text', { nullable: true })
  previousClosedBy: string | null;

  /** Cuándo se volvió a llamar. */
  @Column('timestamptz', { nullable: true })
  recalledAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
