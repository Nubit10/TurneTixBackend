import {
  BeforeInsert,
  BeforeUpdate,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { normalizedName } from '../../common/helpers/normalized-name';
import { QueueMode } from '../interfaces/queue-mode';

export const SERVICE_NAME_UNIQUE = 'services_business_name_unique';

/** Un servicio del negocio (monolito: `Servicio`). Sin prefijo (SPEC-42). */
@Entity('services')
@Index(SERVICE_NAME_UNIQUE, ['businessId', 'nameKey'], { unique: true })
@Index('services_business_admissions_unique', ['businessId'], {
  unique: true,
  where: '"isAdmissions"',
})
@Index('services_business_external_key_unique', ['businessId', 'externalKey'], {
  unique: true,
})
export class Service {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @Column('text')
  name: string;

  /** `name` normalizado (ver `normalizedName`): lo que hace único al nombre. */
  @Column('text')
  nameKey: string;

  @Column({ type: 'enum', enum: QueueMode, default: QueueMode.BY_PROFESSIONAL })
  queueMode: QueueMode;

  @Column('bool', { default: true })
  isActive: boolean;

  /**
   * SPEC-36: el servicio de Admisiones (uno por negocio, fila compartida). Sus
   * consultorios son las ventanillas de admisión de las salas.
   */
  @Column('bool', { default: false })
  isAdmissions: boolean;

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
