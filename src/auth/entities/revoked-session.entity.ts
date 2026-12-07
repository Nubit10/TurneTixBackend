import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

/**
 * Sesiones cerradas con "Cerrar sesión" o anuladas. El token es un JWT y
 * borrarlo del cliente no lo invalida: aquí queda hasta su tope de 12 h.
 */
@Entity('revoked_sessions')
export class RevokedSession {
  @PrimaryColumn('uuid')
  sessionId: string;

  @Column('uuid', { nullable: true })
  userId: string | null;

  @Index()
  @Column('timestamptz')
  expiresAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
