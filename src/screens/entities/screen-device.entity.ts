import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Screen } from './screen.entity';

export const MAX_DEVICES_PER_SCREEN = 3;

/**
 * UN APARATO de un televisor (SPEC-38): la pantalla física. Un televisor del
 * sistema (sala, qué muestra, diseño) puede verse en varios a la vez. Cada
 * uno tiene su token (`<id>.<secreto>`), que no vence: deja de valer al
 * desvincularlo o al borrar el televisor.
 */
@Entity('screen_devices')
@Index(['screenId'])
export class ScreenDevice {
  /** Va también en el token. */
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  screenId: string;

  @ManyToOne(() => Screen, (s) => s.devices, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'screenId' })
  screen?: Screen;

  @Column('uuid')
  businessId: string;

  @Column('text')
  name: string;

  /** SHA-256 del secreto del token. */
  @Index({ unique: true })
  @Column('text')
  tokenHash: string;

  /** D5: si este aparato dice el llamado en voz alta. */
  @Column('boolean', { default: true })
  voice: boolean;

  @Column('timestamptz')
  linkedAt: Date;

  /** Al abrir el canal, como mucho una vez por minuto. */
  @Column('timestamptz', { nullable: true })
  lastConnectionAt: Date | null;

  /** `TurnosTV/<versión>` del `User-Agent` de la app. */
  @Column('text', { nullable: true })
  appVersion: string | null;

  /** El `User-Agent` y la IP que se vieron al vincular. */
  @Column('text', { nullable: true })
  agent: string | null;

  @Column('text', { nullable: true })
  ip: string | null;

  @Column('uuid', { nullable: true })
  linkedBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
