import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Un plan que se vende (SPEC-56). Los precios van en pesos colombianos, sin
 * decimales, y se cambian desde el panel: nunca están escritos en el código
 * que cobra.
 */
@Entity('plans')
export class Plan {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('text')
  name: string;

  /** Para quién es, en una frase. */
  @Column('text', { default: '' })
  description: string;

  /** Si conecta la agenda con el sistema de la institución. */
  @Column('bool', { default: false })
  integration: boolean;

  /** La primera sede, con un televisor. */
  @Column('int')
  monthlyPrice: number;

  @Column('int')
  extraScreenPrice: number;

  /** Por sede, sin autorización del dueño. */
  @Column('int')
  maxScreens: number;

  /** Cada sede más, con un televisor. */
  @Column('int')
  extraSitePrice: number;

  /** Puesta en marcha: una sola vez. */
  @Column('int', { default: 0 })
  setupPrice: number;

  @Column('int', { default: 0 })
  siteSetupPrice: number;

  /** Publicidad en los televisores, al mes. 0: incluida. */
  @Column('int', { default: 0 })
  adsPrice: number;

  /** El panel avisa si un precio acordado baja de aquí. */
  @Column('int', { default: 0 })
  minimumMonthlyPrice: number;

  /** Lo que incluye, una línea por punto. */
  @Column('text', { array: true, default: '{}' })
  features: string[];

  @Column('int', { default: 0 })
  position: number;

  /** Apagado no se ofrece a clientes nuevos; los que lo tienen siguen igual. */
  @Column('bool', { default: true })
  isActive: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
