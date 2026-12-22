import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** Un evento ya armado, para todas las conexiones del negocio (7 días). */
@Entity('integration_events')
@Index(['businessId', 'id'])
@Index(['occurredAt'])
export class IntegrationEvent {
  /** ULID: ordenable, sirve de cursor. */
  @PrimaryColumn('text')
  id: string;

  @Column('uuid')
  businessId: string;

  @Column('text')
  type: string;

  @Column('jsonb')
  data: Record<string, unknown>;

  @Column('timestamptz')
  occurredAt: Date;
}
