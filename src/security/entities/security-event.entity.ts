import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Un apunte del registro de actividad (monolito: `eventos_seguridad`).
 *
 * Sin relaciones a propósito: el nombre de quien lo hizo se copia en el
 * momento (`userName`), porque resolverlo por relación daría el de HOY, o
 * ninguno si la cuenta ya no existe.
 */
@Entity('security_events')
@Index(['businessId', 'occurredAt'])
@Index(['businessId', 'type', 'occurredAt'])
@Index(['businessId', 'userId', 'occurredAt'])
export class SecurityEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid', { nullable: true })
  businessId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  occurredAt: Date;

  @Column('text')
  type: string;

  @Column('bool')
  success: boolean;

  @Column('uuid', { nullable: true })
  userId: string | null;

  @Column('text', { nullable: true })
  userName: string | null;

  @Column('text', { nullable: true })
  identifier: string | null;

  @Column('text', { nullable: true })
  ip: string | null;

  @Column('jsonb', { nullable: true })
  detail: Record<string, unknown> | null;
}
