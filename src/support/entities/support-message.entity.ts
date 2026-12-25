import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { SupportFileKind } from '../helpers/support-files';
import { SupportTicket } from './support-ticket.entity';

/** Un mensaje del soporte: texto, un archivo, o los dos (SPEC-55). */
@Entity('support_messages')
@Index(['ticketId', 'createdAt'])
export class SupportMessage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  ticketId: string;

  @ManyToOne(() => SupportTicket, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ticketId' })
  ticket?: SupportTicket;

  /** true: lo escribió el soporte; false: quien pidió ayuda. */
  @Column('bool')
  fromSupport: boolean;

  /** El saludo que respondió solo (SPEC-59): no es de una persona. */
  @Column('bool', { default: false })
  isAutomatic: boolean;

  @Column('varchar', { length: 160 })
  authorName: string;

  @Column('text', { default: '' })
  text: string;

  @Column('varchar', { length: 120, nullable: true })
  fileName: string | null;

  @Column('varchar', { length: 10, nullable: true })
  fileKind: SupportFileKind | null;

  @Column('varchar', { length: 100, nullable: true })
  fileType: string | null;

  @Column('int', { nullable: true })
  fileBytes: number | null;

  /** Cómo se llama en el disco del servidor. Null: no tenía, o ya se borró. */
  @Column('varchar', { length: 40, nullable: true })
  storedAs: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  fileDeletedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
