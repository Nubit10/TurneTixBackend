import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * El par de llaves con el que el servidor firma los avisos (VAPID, SPEC-55).
 * Una sola fila: la crea el servidor la primera vez. Si cambia, todos los
 * equipos tienen que volver a activar los avisos.
 */
@Entity('push_keys')
export class PushKey {
  @PrimaryColumn('int')
  id: number;

  @Column('text')
  publicKey: string;

  /** Cifrada con la clave del servidor (`SecretsService`). */
  @Column('text')
  privateKeyEncrypted: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
