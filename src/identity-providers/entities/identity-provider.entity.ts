import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { HttpLoginConfig } from '../helpers/provider-config';
import { IdentityProviderKind } from '../interfaces/identity-provider-kind';

/**
 * Cómo valida el negocio a su personal contra SU sistema (SPEC-33). Uno por
 * negocio. Las cabeceras con llaves van cifradas (SPEC-03) y nunca vuelven
 * al panel.
 */
@Entity('identity_providers')
@Index('identity_providers_business_unique', ['businessId'], { unique: true })
export class IdentityProvider {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @Column({
    type: 'enum',
    enum: IdentityProviderKind,
    default: IdentityProviderKind.HTTP_LOGIN,
  })
  kind: IdentityProviderKind;

  /** "Salud Plus": sale en los mensajes al usuario. */
  @Column('text')
  displayName: string;

  @Column('jsonb')
  config: HttpLoginConfig;

  /** `ProviderSecrets` en JSON, cifrado. */
  @Column('text', { select: false })
  secretsEncrypted: string;

  /** Apagado = nadie valida afuera (los locales, sí). */
  @Column('bool', { default: true })
  isActive: boolean;

  @Column('uuid', { nullable: true })
  updatedBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
