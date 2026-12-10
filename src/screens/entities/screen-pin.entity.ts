import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';

export const ONE_ACTIVE_SCREEN_PIN = 'screen_pins_one_active';

/**
 * El PIN fijo de los televisores de un negocio (SPEC-20; monolito:
 * `PinPantalla`). Uno vigente como mucho: crear otro anula el anterior.
 */
@Entity('screen_pins')
@Index(ONE_ACTIVE_SCREEN_PIN, ['businessId'], {
  unique: true,
  where: '"cancelledAt" IS NULL',
})
export class ScreenPin {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  /** Huella con clave: para comparar sin guardar el PIN. */
  @Column('text')
  pinHash: string;

  /** Cifrado (SPEC-03): el administrador lo ve para dictarlo. */
  @Column('text')
  pinEncrypted: string;

  @Column('uuid', { nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column('timestamptz', { nullable: true })
  cancelledAt: Date | null;
}
