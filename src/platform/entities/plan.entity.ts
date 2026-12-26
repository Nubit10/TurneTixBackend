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

  /** La primera sede, con sus televisores incluidos. */
  @Column('int')
  monthlyPrice: number;

  /** Cada televisor por encima de los incluidos. */
  @Column('int')
  extraScreenPrice: number;

  /** Los televisores que ya vienen en la sede principal (SPEC-65). */
  @Column('int')
  includedScreens: number;

  /** Cada sede más, con sus propios televisores incluidos. */
  @Column('int')
  extraSitePrice: number;

  /** Los televisores que ya vienen en cada sede más, dentro de su valor. */
  @Column('int', { default: 2 })
  siteIncludedScreens: number;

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
