import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';
import { ScreenGroup } from '../../screen-groups/entities/screen-group.entity';

/**
 * Un televisor vinculado con el PIN del negocio (SPEC-20; monolito:
 * `Pantalla`). Su token no vence: deja de valer solo al desvincularlo.
 */
@Entity('screens')
@Index(['businessId'])
export class Screen {
  /** Va también en el token (`<id>.<secreto>`): lo pone el servicio. */
  @PrimaryColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  @Column('text')
  name: string;

  /** SHA-256 del secreto del token: el secreto solo lo tiene el televisor. */
  @Index({ unique: true })
  @Column('text')
  tokenHash: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** Al abrir el canal, como mucho una vez por minuto. */
  @Column('timestamptz', { nullable: true })
  lastConnectionAt: Date | null;

  /** `TurnosTV/<versión>` del `User-Agent` de la app. */
  @Column('text', { nullable: true })
  appVersion: string | null;

  @Column('timestamptz', { nullable: true })
  revokedAt: Date | null;

  /** Su grupo de TV (SPEC-21, D3). Null = sin grupo: muestra todo. */
  @Index()
  @Column('uuid', { nullable: true })
  groupId: string | null;

  @ManyToOne(() => ScreenGroup, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'groupId' })
  group?: ScreenGroup | null;
}
