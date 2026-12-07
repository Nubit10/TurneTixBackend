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
import { Service } from '../../services/entities/service.entity';

export const OFFICE_NAME_UNIQUE = 'offices_business_name_unique';

/**
 * Un consultorio o ventanilla (monolito: `Modulo`). Su nombre es lo único que
 * tiene el paciente para saber a qué puerta entrar.
 */
@Entity('offices')
@Index(OFFICE_NAME_UNIQUE, ['businessId', 'nameKey'], { unique: true })
@Index('offices_business_external_key_unique', ['businessId', 'externalKey'], {
  unique: true,
})
@Index(['serviceId'])
export class Office {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @Column('text')
  name: string;

  @Column('text')
  nameKey: string;

  /** Sin servicio = vale para cualquiera. Al borrar el servicio queda en null. */
  @Column('uuid', { nullable: true })
  serviceId: string | null;

  @ManyToOne(() => Service, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'serviceId' })
  service?: Service | null;

  @Column('bool', { default: true })
  isActive: boolean;

  /** Número en pantalla puesto A MANO (1–999). Manda sobre el del nombre. */
  @Column('int', { nullable: true })
  number: number | null;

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
