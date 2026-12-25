import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';

/** Un celular o un computador que pidió recibir avisos (SPEC-55). */
@Entity('push_subscriptions')
export class PushSubscription {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user?: User;

  /** A dónde se manda: la dirección que da el navegador de ese equipo. */
  @Column('text', { unique: true })
  endpoint: string;

  /** Las dos llaves del equipo: con ellas se cifra lo que se le manda. */
  @Column('varchar', { length: 120 })
  p256dh: string;

  @Column('varchar', { length: 60 })
  auth: string;

  /** «Chrome en Android»: para reconocerlo en la lista. */
  @Column('varchar', { length: 80 })
  device: string;

  /** El dominio donde se activó: con él se identifica el servidor al enviar. */
  @Column('varchar', { length: 200, nullable: true })
  site: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastSentAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
