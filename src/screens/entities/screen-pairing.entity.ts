import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export const PAIRING_CODE_UNIQUE = 'screen_pairings_code_unique';

/**
 * Un televisor sin vincular esperando que el administrador escriba su código
 * (SPEC-37). Vive 10 minutos; al vincularlo, guarda el token cifrado hasta
 * entregarlo una vez y se borra.
 */
@Entity('screen_pairings')
@Index(PAIRING_CODE_UNIQUE, ['codeHash'], {
  unique: true,
  where: '"codeHash" IS NOT NULL',
})
export class ScreenPairing {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Huella con clave del código; null en cuanto se usa. */
  @Column('text', { nullable: true })
  codeHash: string | null;

  /** SHA-256 del secreto con que el televisor pregunta. */
  @Column('text')
  secretHash: string;

  /** `X-Device-Id` del televisor. */
  @Index()
  @Column('text', { nullable: true })
  deviceId: string | null;

  @Column('text', { nullable: true })
  agent: string | null;

  @Column('text', { nullable: true })
  ip: string | null;

  @Index()
  @Column('timestamptz')
  expiresAt: Date;

  @Column('uuid', { nullable: true })
  screenId: string | null;

  /** El token para entregarlo una vez al televisor. */
  /** SPEC-38: el aparato que se creó con este vínculo. */
  @Column('uuid', { nullable: true })
  screenDeviceId: string | null;

  @Column('text', { nullable: true })
  tokenEncrypted: string | null;

  @Column('timestamptz', { nullable: true })
  linkedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
