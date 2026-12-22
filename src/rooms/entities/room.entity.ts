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
import { Screen } from '../../screens/entities/screen.entity';

export const ROOM_NAME_UNIQUE = 'rooms_business_name_unique';

/**
 * Una SALA del negocio (SPEC-30): "Sala de espera Odontología", en el piso 1.
 * Dentro van sus televisores. Reemplaza a los grupos de TV de SPEC-21.
 */
@Entity('rooms')
@Index(ROOM_NAME_UNIQUE, ['businessId', 'nameKey'], { unique: true })
export class Room {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  @Column('text')
  name: string;

  /** Lo que hace único al nombre: sin mayúsculas ni espacios de más. */
  @Column('text')
  nameKey: string;

  /** Texto libre ("Piso 1"), D1. Null = sin piso. */
  @Column('text', { nullable: true })
  floor: string | null;

  /** Orden en el panel. */
  @Column('int', { default: 0 })
  position: number;

  @Column('uuid', { nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @OneToMany(() => Screen, (s) => s.room)
  screens?: Screen[];
}
