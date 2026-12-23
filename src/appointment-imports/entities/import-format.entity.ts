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
import { Business } from '../../businesses/entities/business.entity';
import { normalizedName } from '../../common/helpers/normalized-name';
import { DateOrder, NameOrder } from '../interfaces/import-format';
import type { FormatColumns } from '../interfaces/import-format';

export const IMPORT_FORMAT_NAME_UNIQUE =
  'appointment_import_formats_name_unique';

/** Cómo se lee el archivo de citas de un negocio (SPEC-49). */
@Entity('appointment_import_formats')
@Index(IMPORT_FORMAT_NAME_UNIQUE, ['businessId', 'nameKey'], { unique: true })
export class ImportFormat {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  @Column('text')
  name: string;

  @Column('text')
  nameKey: string;

  /** Dato de la cita → título de su columna en el archivo. */
  @Column('jsonb')
  columns: FormatColumns;

  @Column({ type: 'enum', enum: DateOrder })
  dateOrder: DateOrder;

  @Column({ type: 'enum', enum: NameOrder })
  nameOrder: NameOrder;

  /** Sin FK: es un rastro. */
  @Column('uuid', { nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @BeforeInsert()
  @BeforeUpdate()
  syncNameKey() {
    this.nameKey = normalizedName(this.name);
  }
}
