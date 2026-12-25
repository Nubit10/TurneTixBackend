import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

export const BILLING_SETTINGS_ID = 1;

/** Descuentos por periodo y días de plazo, iguales para todos (SPEC-56). Una sola fila. */
@Entity('billing_settings')
export class BillingSettings {
  @PrimaryColumn('int')
  id: number;

  /** En porcentaje. El mensual no tiene. */
  @Column('int', { default: 3 })
  quarterlyDiscount: number;

  @Column('int', { default: 6 })
  semiannualDiscount: number;

  @Column('int', { default: 10 })
  annualDiscount: number;

  @Column('int', { default: 15 })
  privateGraceDays: number;

  @Column('int', { default: 60 })
  publicGraceDays: number;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
