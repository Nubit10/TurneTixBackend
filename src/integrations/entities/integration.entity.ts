import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** Una conexión con el sistema del negocio (SPEC-32). */
@Entity('integrations')
@Index('integrations_business_name_unique', ['businessId', 'nameKey'], {
  unique: true,
})
@Index('integrations_key_hash_unique', ['keyHash'], { unique: true })
export class Integration {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @Column('text')
  name: string;

  /** El nombre en minúsculas y sin acentos: único por negocio. */
  @Column('text')
  nameKey: string;

  @Column('boolean', { default: true })
  isActive: boolean;

  @Column('text', { array: true, default: '{}' })
  scopes: string[];

  /** `dtk_live_<id corto>`: lo único visible de la llave. */
  @Column('text')
  keyPrefix: string;

  /** sha256 de la llave completa; la llave se muestra una sola vez. */
  @Column('text', { select: false })
  keyHash: string;

  /** Para verificar los webhooks que nos manda (cifrado). */
  @Column('text', { select: false })
  inboundSecretEncrypted: string;

  @Column('text', { nullable: true })
  webhookUrl: string | null;

  /** Con él firmamos lo que le mandamos (cifrado). */
  @Column('text', { nullable: true, select: false })
  webhookSecretEncrypted: string | null;

  @Column('text', { array: true, default: '{*}' })
  events: string[];

  @Column('int', { default: 0 })
  webhookFailures: number;

  @Column('boolean', { default: false })
  webhookDisabled: boolean;

  @Column('timestamptz', { nullable: true })
  lastUsedAt: Date | null;

  @Column('uuid', { nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
