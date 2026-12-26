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
import type { Presentation } from '../../screen-filter/helpers/presentation';
import type { ScreenLayout, StoredMedia } from '../helpers/screen-display';
import { ScreenDevice } from './screen-device.entity';
import { ScreenRoom } from './screen-room.entity';

export const SCREEN_NAME_UNIQUE = 'screens_floor_name_unique';
export const SCREEN_PIN_UNIQUE = 'screens_business_pin_unique';

/**
 * Un TELEVISOR (SPEC-30): está en un piso y muestra salas de espera de ese
 * piso (SPEC-62). Es la configuración (qué muestra, diseño); los aparatos que la muestran son sus
 * `ScreenDevice` (SPEC-38), hasta 3.
 */
@Entity('screens')
@Index(['businessId'])
@Index(SCREEN_NAME_UNIQUE, ['businessId', 'floor', 'nameKey'], { unique: true })
@Index(SCREEN_PIN_UNIQUE, ['businessId', 'pinHash'], {
  unique: true,
  where: '"pinHash" IS NOT NULL',
})
export class Screen {
  /** Va también en el token (`<id>.<secreto>`). */
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  @Column('int')
  floor: number;

  @Column('text')
  name: string;

  @Column('text')
  nameKey: string;

  /** Orden dentro del piso. */
  @Column('int', { default: 0 })
  position: number;

  /** Huella con clave del PIN (SPEC-20). Null solo en los que vienen de antes. */
  @Column('text', { nullable: true })
  pinHash: string | null;

  /** Cifrado (SPEC-03): el administrador lo ve para dictarlo. */
  @Column('text', { nullable: true })
  pinEncrypted: string | null;

  /** Su columna Servicio (SPEC-21, regla 14); null = la general. */
  @Column('jsonb', { nullable: true })
  presentation: Presentation | null;

  /** Dónde va cada sección (SPEC-31); null = el de fábrica. */
  @Column('jsonb', { nullable: true })
  layout: ScreenLayout | null;

  /** Qué videos e imágenes muestra (SPEC-31); null = el de fábrica. */
  @Column('jsonb', { nullable: true })
  media: StoredMedia | null;

  @Column('uuid', { nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  /** Las salas de espera que muestra, con todo lo que haya en ellas (SPEC-62). */
  @OneToMany(() => ScreenRoom, (r) => r.screen)
  rooms?: ScreenRoom[];

  @OneToMany(() => ScreenDevice, (d) => d.screen)
  devices?: ScreenDevice[];
}
