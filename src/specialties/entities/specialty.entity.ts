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
import {
  catalogNameKey,
  sanitizeName,
} from '../../common/helpers/catalog-name';
import { Service } from '../../services/entities/service.entity';

export const SPECIALTY_NAME_UNIQUE = 'specialties_service_name_unique';
/** RESTRICT: un servicio con especialidades no se borra. */
export const SPECIALTY_SERVICE_FK = 'specialties_service_fk';

/**
 * Una especialidad dentro de un servicio (Pediatría, Ginecología…). Otra cosa
 * que un specialtya, pero se maneja igual: la crea el administrador y es del
 * MÉDICO (monolito: `Especialidad`).
 */
@Entity('specialties')
@Index(SPECIALTY_NAME_UNIQUE, ['businessId', 'serviceId', 'nameKey'], {
  unique: true,
})
@Index(['serviceId'])
export class Specialty {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  /** No cambia después de crear. */
  @Column('uuid')
  serviceId: string;

  @ManyToOne(() => Service, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'serviceId',
    foreignKeyConstraintName: SPECIALTY_SERVICE_FK,
  })
  service?: Service;

  @Column('text')
  name: string;

  /** `name` saneado y en minúsculas: único dentro del servicio. */
  @Column('text')
  nameKey: string;

  @Column('bool', { default: true })
  isActive: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @BeforeInsert()
  @BeforeUpdate()
  normalizeFields() {
    if (this.name) {
      this.name = sanitizeName(this.name);
      this.nameKey = catalogNameKey(this.name);
    }
  }
}
