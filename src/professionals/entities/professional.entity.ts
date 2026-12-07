import {
  BeforeInsert,
  BeforeUpdate,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { normalizedName } from '../../common/helpers/normalized-name';
import { Office } from '../../offices/entities/office.entity';
import { Service } from '../../services/entities/service.entity';
import { Shift } from '../interfaces/shift';

export const PROFESSIONAL_NAME_UNIQUE = 'professionals_business_name_unique';
/** RESTRICT: un servicio con médicos no se borra. */
export const PROFESSIONAL_SERVICE_FK = 'professionals_service_fk';

/**
 * Un médico (monolito: `Profesional`). No se borra: se desactiva, porque su
 * nombre está en el histórico de los turnos que llamó.
 */
@Entity('professionals')
@Index(PROFESSIONAL_NAME_UNIQUE, ['businessId', 'nameKey'], { unique: true })
@Index(
  'professionals_business_external_key_unique',
  ['businessId', 'externalKey'],
  { unique: true },
)
@Index('professionals_user_unique', ['userId'], { unique: true })
@Index(['serviceId'])
@Index(['officeId'])
export class Professional {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @Column('text')
  name: string;

  /** `name` normalizado: lo que hace único al nombre en el negocio. */
  @Column('text')
  nameKey: string;

  /** Tiene que ser un servicio BY_PROFESSIONAL. */
  @Column('uuid')
  serviceId: string;

  @ManyToOne(() => Service, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'serviceId',
    foreignKeyConstraintName: PROFESSIONAL_SERVICE_FK,
  })
  service?: Service;

  /** Jornada habitual. */
  @Column({ type: 'enum', enum: Shift, default: Shift.FULL_DAY })
  shift: Shift;

  /** "Siempre día completo": la carga de citas no le cambia la jornada. */
  @Column('bool', { default: false })
  fixedShift: boolean;

  /** Consultorio habitual. */
  @Column('uuid', { nullable: true })
  officeId: string | null;

  @ManyToOne(() => Office, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'officeId' })
  office?: Office | null;

  /** La carga de citas no le cambia el consultorio. */
  @Column('bool', { default: false })
  fixedOffice: boolean;

  @Column('bool', { default: true })
  isActive: boolean;

  /** Cuenta del sistema del médico (módulo 7). La API de la ficha no la escribe. */
  @Column('uuid', { nullable: true })
  userId: string | null;

  /** Cómo lo nombra el reporte de citas. Solo lo escribe la carga (módulo 5). */
  @Column('text', { nullable: true })
  externalKey: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @BeforeInsert()
  @BeforeUpdate()
  normalizeFields() {
    if (this.name) {
      this.name = this.name.trim();
      this.nameKey = normalizedName(this.name);
    }
  }
}
