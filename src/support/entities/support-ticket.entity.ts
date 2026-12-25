import {
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { Business } from '../../businesses/entities/business.entity';
import { Professional } from '../../professionals/entities/professional.entity';
import type { SupportRole } from '../interfaces/support-requester';
import { SupportStatus } from '../interfaces/support-status';
import { SupportTopic } from '../interfaces/support-topic';

/**
 * Un ticket de soporte (SPEC-55): lo abre una persona de un negocio y lo cierra
 * solo el dueño. El último mensaje y los sin leer van aquí para que las listas
 * no lean la conversación.
 */
@Entity('support_tickets')
@Index(['status', 'lastMessageAt'])
@Index(['businessId', 'lastMessageAt'])
@Index(['userId', 'lastMessageAt'])
@Index(['professionalId', 'lastMessageAt'])
export class SupportTicket {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Con el que se nombra: «Ticket 27». */
  @Column('int', { unique: true })
  @Generated('increment')
  number: number;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  /** La cuenta que lo abrió; null si fue un médico o si la cuenta ya no existe. */
  @Column('uuid', { nullable: true })
  userId: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'userId' })
  user?: User | null;

  @Column('uuid', { nullable: true })
  professionalId: string | null;

  @ManyToOne(() => Professional, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'professionalId' })
  professional?: Professional | null;

  /** Copia: el historial sigue diciendo quién fue aunque cambie la cuenta. */
  @Column('varchar', { length: 160 })
  requesterName: string;

  @Column('varchar', { length: 12 })
  requesterRole: SupportRole;

  @Column({ type: 'enum', enum: SupportTopic })
  topic: SupportTopic;

  @Column({
    type: 'enum',
    enum: SupportStatus,
    default: SupportStatus.OPEN,
  })
  status: SupportStatus;

  /** Se sigue atendiendo aunque termine la jornada. */
  @Column('bool', { default: false })
  isPriority: boolean;

  @Column('int', { default: 0 })
  unreadBySupport: number;

  @Column('int', { default: 0 })
  unreadByRequester: number;

  @Column('varchar', { length: 160, default: '' })
  lastText: string;

  @Column('bool', { default: false })
  lastFromSupport: boolean;

  @Column({ type: 'timestamptz' })
  lastMessageAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column('uuid', { nullable: true })
  closedBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
