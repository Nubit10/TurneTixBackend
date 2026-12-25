import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type {
  SupportSpecialDay,
  SupportWeekDay,
} from '../helpers/support-hours';

export const SUPPORT_HOURS_ID = 1;

/**
 * El horario del soporte (SPEC-58). Una sola fila; mientras no exista rige
 * `FIRST_SUPPORT_HOURS`.
 */
@Entity('support_hours')
export class SupportHours {
  @PrimaryColumn('int')
  id: number;

  @Column('jsonb')
  week: SupportWeekDay[];

  @Column('bool')
  closedOnHolidays: boolean;

  @Column('jsonb')
  specialDays: SupportSpecialDay[];

  @Column('bool')
  ringOffHours: boolean;

  @Column('bool', { default: false })
  acceptsOffHours: boolean;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
