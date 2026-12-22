import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

/** Idempotencia: la respuesta a un `Idempotency-Key` / `id` del sobre (24 h). */
@Entity('integration_requests')
@Index(['createdAt'])
export class IntegrationRequest {
  @PrimaryColumn('uuid')
  integrationId: string;

  @PrimaryColumn('text')
  key: string;

  /** sha256 del comando: el mismo id con otro cuerpo es un conflicto. */
  @Column('text')
  fingerprint: string;

  @Column('int')
  statusCode: number;

  @Column('jsonb')
  response: unknown;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
