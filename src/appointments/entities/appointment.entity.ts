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
import { AppointmentImport } from '../../appointment-imports/entities/appointment-import.entity';
import { Professional } from '../../professionals/entities/professional.entity';
import { Service } from '../../services/entities/service.entity';
import {
  AppointmentOrigin,
  AppointmentStatus,
} from '../interfaces/appointment-status';

/** Mismo día, paciente, médico y hora: canceladas incluidas (la carga no duplica). */
export const APPOINTMENT_OF_DAY = 'appointment_of_day';
/** Un cupo no se entrega dos veces A MANO; el reporte sí apila pacientes. */
export const APPOINTMENTS_MANUAL_SLOT = 'appointments_manual_slot';
/** Lo mismo que `APPOINTMENT_OF_DAY` para quien llegó sin documento (SPEC-49). */
export const APPOINTMENT_WITHOUT_DOCUMENT = 'appointment_without_document';
export const APPOINTMENT_PROFESSIONAL_FK = 'appointments_professional_fk';
export const APPOINTMENT_SERVICE_FK = 'appointments_service_fk';
export const APPOINTMENT_EXTERNAL_ID =
  'appointments_business_external_id_unique';

/** La cita de un paciente (monolito: `Cita`). Cancelar no la borra. */
@Entity('appointments')
@Index(
  APPOINTMENT_OF_DAY,
  ['businessId', 'date', 'patientDocument', 'professionalId', 'startsAt'],
  { unique: true },
)
// En Postgres dos nulos no chocan: sin documento manda el nombre.
@Index(
  APPOINTMENT_WITHOUT_DOCUMENT,
  ['businessId', 'date', 'professionalId', 'startsAt', 'patientKey'],
  { unique: true, where: `"patientDocument" IS NULL` },
)
@Index(
  APPOINTMENTS_MANUAL_SLOT,
  ['businessId', 'date', 'professionalId', 'startsAt'],
  {
    unique: true,
    where: `"origin" = 'MANUAL' AND "status" <> 'CANCELLED'`,
  },
)
@Index(APPOINTMENT_EXTERNAL_ID, ['businessId', 'externalId'], {
  unique: true,
  where: `"externalId" IS NOT NULL`,
})
@Index(['businessId', 'date'])
@Index(['businessId', 'date', 'professionalId'])
@Index(['businessId', 'patientDocument'])
@Index(['serviceId'])
export class Appointment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  /**
   * Normalizado al guardar (`normalizeDocument`). Null si el archivo de citas
   * del negocio no lo trae (SPEC-49).
   */
  @Column('text', { nullable: true })
  patientDocument: string | null;

  /** Tal como lo trae el reporte (CC, TI, RC); solo lo llena la carga. */
  @Column('text', { nullable: true })
  documentType: string | null;

  @Column('text')
  patientName: string;

  /** Los nombres sin los apellidos, si el archivo permite saberlo (SPEC-49). */
  @Column('text', { nullable: true })
  patientFirstName: string | null;

  /** `personKey(patientName)`: solo en las citas sin documento (SPEC-49). */
  @Column('text', { nullable: true })
  patientKey: string | null;

  @Column('uuid')
  professionalId: string;

  @ManyToOne(() => Professional, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'professionalId',
    foreignKeyConstraintName: APPOINTMENT_PROFESSIONAL_FK,
  })
  professional?: Professional;

  /** El del médico al agendar o mover. */
  @Column('uuid')
  serviceId: string;

  @ManyToOne(() => Service, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'serviceId',
    foreignKeyConstraintName: APPOINTMENT_SERVICE_FK,
  })
  service?: Service;

  @Column('timestamptz')
  startsAt: Date;

  /** AAAA-MM-DD en la zona horaria del negocio, calculado al guardar. */
  @Column('text')
  date: string;

  @Column({
    type: 'enum',
    enum: AppointmentStatus,
    default: AppointmentStatus.SCHEDULED,
  })
  status: AppointmentStatus;

  @Column({
    type: 'enum',
    enum: AppointmentOrigin,
    default: AppointmentOrigin.MANUAL,
  })
  origin: AppointmentOrigin;

  /** El id de la cita en el sistema del negocio (SPEC-32). */
  @Column('text', { nullable: true })
  externalId: string | null;

  /** Procedimiento y código CUPS del reporte (SPEC-10). */
  @Column('text', { nullable: true })
  procedure: string | null;

  @Column('text', { nullable: true })
  cups: string | null;

  @Column('uuid', { nullable: true })
  createdBy: string | null;

  /** La PRIMERA hora que se le dio al paciente, no la anterior. */
  @Column('timestamptz', { nullable: true })
  originalStartsAt: Date | null;

  @Column('int', { default: 0 })
  rescheduleCount: number;

  @Column('timestamptz', { nullable: true })
  rescheduledAt: Date | null;

  @Column('uuid', { nullable: true })
  rescheduledBy: string | null;

  @Column('text', { nullable: true })
  rescheduleReason: string | null;

  @Column('timestamptz', { nullable: true })
  cancelledAt: Date | null;

  @Column('uuid', { nullable: true })
  cancelledBy: string | null;

  @Column('text', { nullable: true })
  cancelReason: string | null;

  /** El médico con que vino del reporte. Sin FK: es un rastro. */
  @Column('uuid', { nullable: true })
  reportProfessionalId: string | null;

  @Column('uuid', { nullable: true })
  previousProfessionalId: string | null;

  @Column('timestamptz', { nullable: true })
  reassignedAt: Date | null;

  @Column('uuid', { nullable: true })
  reassignedBy: string | null;

  @Column('text', { nullable: true })
  reassignReason: string | null;

  /** La última carga que la creó o la corrigió (SPEC-10). */
  @Column('uuid', { nullable: true })
  importId: string | null;

  @ManyToOne(() => AppointmentImport, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'importId' })
  appointmentImport?: AppointmentImport | null;

  /** Con zona: sin ella el driver lo lee como hora local y lo corre. */
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
