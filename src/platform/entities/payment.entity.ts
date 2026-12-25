import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { PaymentConcept } from '../interfaces/billing';
import { Organization } from './organization.entity';

/** Un pago de un cliente (SPEC-56). No se borra: se anula. */
@Entity('payments')
@Index(['organizationId', 'paidOn'])
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  organizationId: string;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organizationId' })
  organization?: Organization;

  @Column({
    type: 'enum',
    enum: PaymentConcept,
    default: PaymentConcept.SUBSCRIPTION,
  })
  concept: PaymentConcept;

  /** En pesos colombianos. */
  @Column('int')
  amount: number;

  /** Meses de servicio que paga; 0 en los demás conceptos. */
  @Column('int', { default: 0 })
  months: number;

  @Column('date')
  paidOn: string;

  @Column('date', { nullable: true })
  coversFrom: string | null;

  @Column('date', { nullable: true })
  coversTo: string | null;

  @Column('text', { nullable: true })
  method: string | null;

  /** Factura, recibo o comprobante. */
  @Column('text', { nullable: true })
  reference: string | null;

  @Column('text', { nullable: true })
  note: string | null;

  @Column('uuid', { nullable: true })
  recordedById: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'recordedById' })
  recordedBy?: User | null;

  @Column('timestamptz', { nullable: true })
  voidedAt: Date | null;

  @Column('text', { nullable: true })
  voidReason: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
