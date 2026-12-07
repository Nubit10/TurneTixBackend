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
export const SERVICE_PREFIX_UNIQUE = 'services_business_prefix_unique';

/** Un servicio del negocio (monolito: `Servicio`). Su prefijo arma el código del turno. */
@Entity('services')
@Index(SERVICE_NAME_UNIQUE, ['businessId', 'nameKey'], { unique: true })
@Index(SERVICE_PREFIX_UNIQUE, ['businessId', 'prefix'], { unique: true })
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

  /** 1–3 letras en MAYÚSCULAS ("O" → O-001). */
  @Column('text')
  prefix: string;

  @Column({ type: 'enum', enum: QueueMode, default: QueueMode.BY_PROFESSIONAL })
  queueMode: QueueMode;

  @Column('bool', { default: true })
  isActive: boolean;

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
    if (this.prefix) this.prefix = this.prefix.trim().toUpperCase();
  }
}
