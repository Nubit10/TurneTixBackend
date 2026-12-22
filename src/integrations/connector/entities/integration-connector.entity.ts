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
import { Integration } from '../../entities/integration.entity';
import type {
  ConnectorAuth,
  ConnectorMapping,
  ConnectorRequest,
  ConnectorSchedule,
} from '../helpers/connector-config';
import type { AdapterKind } from '../adapters/agenda-adapter';
import type { SaludPlusSettings } from '../adapters/saludplus/saludplus-api';

export type ConnectorRunStatus = 'ok' | 'failed' | 'stopped';

/**
 * El conector del negocio (SPEC-34): DigiTurno entra a SU sistema y trae la
 * agenda. Uno por negocio (D3); pertenece a una conexión de SPEC-32, que es
 * la que "firma" las citas que crea.
 */
@Entity('integration_connectors')
@Index('integration_connectors_business_unique', ['businessId'], {
  unique: true,
})
export class IntegrationConnector {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @Column('uuid')
  integrationId: string;

  @ManyToOne(() => Integration, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'integrationId' })
  integration?: Integration;

  /** Apagado = no corre solo; "Probar" y "Sincronizar ahora" sí. */
  @Column('boolean', { default: false })
  isActive: boolean;

  /** SPEC-40: qué adaptador habla con su sistema. Los de antes, `generic`. */
  @Column('text', { default: 'generic' })
  adapter: AdapterKind;

  /** SPEC-40: solo Salud Plus (ambiente, clientId, institución). */
  @Column('jsonb', { nullable: true })
  saludplus: SaludPlusSettings | null;

  /** SPEC-40 (D2): idUsuario de Salud Plus → médico de DigiTurno. */
  @Column('jsonb', { default: () => "'{}'::jsonb" })
  professionalLinks: Record<string, string>;

  /** Genérico (SPEC-34). Null con otros adaptadores. */
  @Column('jsonb', { nullable: true })
  auth: ConnectorAuth | null;

  /** `ConnectorSecrets` en JSON, cifrado (SPEC-03). Nunca vuelve al panel. */
  @Column('text', { select: false })
  secretsEncrypted: string;

  @Column('jsonb', { nullable: true })
  request: ConnectorRequest | null;

  @Column('jsonb', { nullable: true })
  mapping: ConnectorMapping | null;

  @Column('jsonb')
  schedule: ConnectorSchedule;

  @Column('timestamptz', { nullable: true })
  lastRunAt: Date | null;

  @Column('timestamptz', { nullable: true })
  lastSuccessAt: Date | null;

  @Column('text', { nullable: true })
  lastStatus: ConnectorRunStatus | null;

  @Column('text', { nullable: true })
  lastError: string | null;

  /** Lo que pasó en la última sincronización, por día. */
  @Column('jsonb', { nullable: true })
  lastSummary: { days: object[] } | null;

  @Column('int', { default: 0 })
  consecutiveFailures: number;

  @Column('uuid', { nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
