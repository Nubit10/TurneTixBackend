import {
  BeforeInsert,
  BeforeUpdate,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { BillingPeriod, ClientKind } from '../interfaces/billing';
import { Plan } from './plan.entity';

/** Un cliente de Turnetix: la institución, con una o varias sedes (`businesses`). SPEC-56. */
@Entity('organizations')
export class Organization {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('text')
  name: string;

  /** La sede que lleva el valor del plan; las demás son adicionales. */
  @Column('uuid', { nullable: true })
  mainSiteId: string | null;

  /** NIT. Solo lo que comparte NIT se cobra como sede. */
  @Column('text', { nullable: true, unique: true })
  taxId: string | null;

  @Column({ type: 'enum', enum: ClientKind, default: ClientKind.PRIVATE })
  kind: ClientKind;

  @Column('text', { nullable: true })
  contactName: string | null;

  @Column('text', { nullable: true })
  contactPhone: string | null;

  @Column('text', { nullable: true })
  contactEmail: string | null;

  @Column('uuid', { nullable: true })
  planId: string | null;

  @ManyToOne(() => Plan, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'planId' })
  plan?: Plan | null;

  @Column({ type: 'enum', enum: BillingPeriod, default: BillingPeriod.MONTHLY })
  period: BillingPeriod;

  /** Lo acordado al mes, si no es el precio de lista. */
  @Column('int', { nullable: true })
  agreedMonthlyPrice: number | null;

  @Column('text', { nullable: true })
  contractNumber: string | null;

  @Column('date', { nullable: true })
  startsOn: string | null;

  /** Hasta cuándo está pagado: el próximo pago vence ese día. */
  @Column('date', { nullable: true })
  expiresOn: string | null;

  /**
   * Hasta cuándo es gratis, si el dueño se lo dio (SPEC-64). Mientras sea igual a
   * `expiresOn`, no ha pagado: el primer pago corre el vencimiento desde aquí.
   */
  @Column('date', { nullable: true })
  trialEndsOn: string | null;

  @Column('text', { nullable: true })
  notes: string | null;

  @Column('timestamptz', { nullable: true })
  suspendedAt: Date | null;

  /** Las sedes que se apagaron al suspender: al reactivar, solo esas se encienden. */
  @Column('uuid', { array: true, default: '{}' })
  suspendedSiteIds: string[];

  /** El último aviso de vencimiento enviado (`fecha:días`), para no repetirlo. */
  @Column('text', { nullable: true })
  lastExpiryNotice: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @BeforeInsert()
  @BeforeUpdate()
  normalizeFields() {
    if (this.name) this.name = this.name.trim();
    for (const field of [
      'taxId',
      'contactName',
      'contactPhone',
      'contactEmail',
      'contractNumber',
      'notes',
    ] as const)
      if (this[field] !== undefined) this[field] = this[field]?.trim() || null;
  }
}
