import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';
import type { Presentation } from '../helpers/presentation';
import { ScreenGroupProgram } from './screen-group-program.entity';
import { ScreenGroupService } from './screen-group-service.entity';
import { ScreenGroupSpecialty } from './screen-group-specialty.entity';

export const SCREEN_GROUP_NAME_UNIQUE = 'screen_groups_business_name_unique';
export const SCREEN_GROUP_PIN_UNIQUE = 'screen_groups_business_pin_unique';

/**
 * Un GRUPO DE TELEVISORES (SPEC-21; monolito: `GrupoTv`): nombre, PIN propio
 * de 3 dígitos y cobertura. Un televisor sin grupo muestra todo. No se borra:
 * se desactiva.
 */
@Entity('screen_groups')
@Index(SCREEN_GROUP_NAME_UNIQUE, ['businessId', 'nameKey'], { unique: true })
@Index(SCREEN_GROUP_PIN_UNIQUE, ['businessId', 'pinHash'], { unique: true })
export class ScreenGroup {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  @Column('text')
  name: string;

  /** Lo que hace único al nombre (ver `groupNameKey`). */
  @Column('text')
  nameKey: string;

  /** Huella con clave, el mismo esquema que el PIN general (SPEC-20). */
  @Column('text')
  pinHash: string;

  /** Cifrado (SPEC-03): el administrador lo ve para dictarlo. */
  @Column('text')
  pinEncrypted: string;

  @Column('boolean', { default: true })
  isActive: boolean;

  /** Qué muestra la columna Servicio en sus televisores; null = la general. */
  @Column('jsonb', { nullable: true })
  presentation: Presentation | null;

  @Column('uuid', { nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @OneToMany(() => ScreenGroupService, (s) => s.group)
  services?: ScreenGroupService[];

  @OneToMany(() => ScreenGroupProgram, (p) => p.group)
  programs?: ScreenGroupProgram[];

  @OneToMany(() => ScreenGroupSpecialty, (s) => s.group)
  specialties?: ScreenGroupSpecialty[];
}
