import {
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';

/**
 * Los ajustes de un negocio (monolito: `Configuracion` + `ReglasCierreTurnos`,
 * una fila "unica"). Aquí una fila por negocio. Los valores de partida viven en
 * `helpers/initial-settings.ts`, no en los `default` de las columnas.
 */
@Entity('business_settings')
export class BusinessSettings {
  @PrimaryColumn('uuid')
  businessId: string;

  @OneToOne(() => Business, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  @Column('bool')
  soundEnabled: boolean;

  /** 0 a 1. */
  @Column('double precision')
  volume: number;

  @Column('text')
  footerMessage: string;

  @Column('int')
  appointmentMinutes: number;

  @Column('text')
  morningStart: string;

  @Column('text')
  morningEnd: string;

  @Column('text')
  afternoonStart: string;

  @Column('text')
  afternoonEnd: string;

  /** Tope del cierre automático de los turnos de la mañana. */
  @Column('text')
  morningCutoff: string;

  @Column('text')
  afternoonCutoff: string;

  /** Gracia tras el fin de la jornada, la última cita o el último llamado. */
  @Column('int')
  closeGraceMinutes: number;

  @Column('uuid', { nullable: true })
  closeRulesUpdatedBy: string | null;

  @Column('timestamptz', { nullable: true })
  closeRulesUpdatedAt: Date | null;

  /** Solo las secciones renombradas: `{ [sectionKey]: nombre }`. */
  @Column('jsonb', { default: {} })
  sectionNames: Record<string, string>;

  /** Las columnas de la cartelera (SPEC-19); null = las de partida. */
  @Column('jsonb', { nullable: true })
  boardColumns: unknown;

  /** Cómo se abrevia cada servicio en la cartelera (SPEC-19). */
  @Column('jsonb', { default: [] })
  abbreviations: unknown;

  /** Fondo de la cartelera: '' de fábrica, 'none' liso, o una URL https (SPEC-19). */
  @Column('text', { default: '' })
  background: string;

  /** La voz del llamado (SPEC-22); null = la de partida. Se valida al leerla. */
  @Column('jsonb', { nullable: true })
  voice: unknown;

  /** Sube en cada guardado de los ajustes: evita pisar el cambio de otro. */
  @Column('int', { default: 1 })
  version: number;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
