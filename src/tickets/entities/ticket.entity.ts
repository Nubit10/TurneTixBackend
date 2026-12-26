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
import { Room } from '../../rooms/entities/room.entity';
import { Professional } from '../../professionals/entities/professional.entity';
import { Service } from '../../services/entities/service.entity';
import { TicketStatus } from '../interfaces/ticket-status';

/** SPEC-41: un turno de admisión se envía a un solo lugar a la vez. */
export const TICKET_REFERRAL_UNIQUE = 'tickets_referred_from_unique';

/**
 * El turno de un paciente (monolito: `Turno`). Nace al registrar su llegada
 * (SPEC-13); llamarlo y cerrarlo, SPEC-15. Sin código ni número (SPEC-42): se
 * llama a la persona por su nombre y se identifica con su `id`.
 */
@Entity('tickets')
@Index(['businessId', 'date', 'status'])
@Index(['businessId', 'date', 'professionalId', 'status'])
@Index(['appointmentId'])
@Index(['businessId', 'date', 'roomId', 'status'])
@Index('tickets_desk_idx', ['deskId'])
@Index(TICKET_REFERRAL_UNIQUE, ['referredFromId'], {
  unique: true,
  where: `"referredFromId" IS NOT NULL AND "status" <> 'CANCELLED'`,
})
export class Ticket {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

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

  // --- Admisiones (SPEC-36) ---

  /** La sala a la que va (turno de admisión). Null en los demás turnos. */
  @Column('uuid', { nullable: true })
  roomId: string | null;

  @ManyToOne(() => Room, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'roomId' })
  room?: Room | null;

  /**
   * SPEC-63: la ventanilla a la que va: solo ella la llama. Null = cualquiera
   * de su sala. Desde dónde la llamaron es `officeId`.
   */
  @Column('uuid', { nullable: true })
  deskId: string | null;

  @ManyToOne(() => Office, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'deskId',
    foreignKeyConstraintName: 'tickets_desk_fk',
  })
  desk?: Office | null;

  /** El nombre (sin apellido) tal como se registró: `patientName` lo trae completo. */
  @Column('text', { nullable: true })
  patientFirstName: string | null;

  /** Quién lo registró (`userId`): portero, admisionista o administrador. */
  @Column('uuid', { nullable: true })
  registeredBy: string | null;

  /**
   * SPEC-41: el turno de admisión del que viene (en el turno del MÉDICO, que
   * nace sin cita cuando la admisionista le envía a la persona).
   */
  @Column('uuid', { nullable: true })
  referredFromId: string | null;

  @ManyToOne(() => Ticket, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'referredFromId' })
  referredFrom?: Ticket | null;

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
