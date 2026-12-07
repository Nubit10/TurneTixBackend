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

export const PROGRAM_NAME_UNIQUE = 'programs_service_name_unique';
/** RESTRICT: un servicio con programas no se borra. */
export const PROGRAM_SERVICE_FK = 'programs_service_fk';

/**
 * Un programa dentro de un servicio (PYM, Crónicos, Ruta materna…). Lo crea el
 * administrador; es del MÉDICO, no del consultorio (monolito: `Programa`).
 */
@Entity('programs')
@Index(PROGRAM_NAME_UNIQUE, ['businessId', 'serviceId', 'nameKey'], {
  unique: true,
})
@Index(['serviceId'])
export class Program {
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
    foreignKeyConstraintName: PROGRAM_SERVICE_FK,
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
