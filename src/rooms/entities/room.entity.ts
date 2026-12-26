import {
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

export const ROOM_NAME_UNIQUE = 'rooms_floor_name_unique';

/**
 * Una SALA DE ESPERA del negocio (SPEC-30): "Odontología", en el piso 1. De
 * ella son los consultorios y las ventanillas que llaman a quien espera ahí, y
 * los televisores de su piso la muestran (SPEC-62).
 */
@Entity('rooms')
@Index(ROOM_NAME_UNIQUE, ['businessId', 'floor', 'nameKey'], { unique: true })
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

  @Column('int')
  floor: number;

  /** Orden en el panel. */
  @Column('int', { default: 0 })
  position: number;

  @Column('uuid', { nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
