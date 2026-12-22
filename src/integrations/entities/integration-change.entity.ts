import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Bandeja de cambios que escribe el disparador de la base sobre `appointments`
 * y `tickets` (solo de negocios con conexiones activas). El servicio de
 * eventos la lee, arma los eventos y borra las filas.
 */
@Entity('integration_changes')
@Index(['id'])
export class IntegrationChange {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id: string;

  @Column('uuid')
  businessId: string;

  /** `appointments` o `tickets`. */
  @Column('text')
  source: string;

  /** `INSERT` o `UPDATE`. */
  @Column('text')
  op: string;

  @Column('jsonb', { nullable: true })
  before: Record<string, unknown> | null;

  @Column('jsonb')
  after: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
