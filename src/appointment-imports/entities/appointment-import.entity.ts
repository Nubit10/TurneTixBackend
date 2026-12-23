import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';

/** Rastro de cada carga del reporte (monolito: `CargaCitas`). Sin datos de pacientes. */
@Entity('appointment_imports')
@Index(['businessId', 'createdAt'])
export class AppointmentImport {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  @Column('text')
  fileName: string;

  /** Con qué formato se leyó (SPEC-49). Null en las cargas anteriores. */
  @Column('text', { nullable: true })
  formatName: string | null;

  /** Sin FK: es un rastro. */
  @Column('uuid', { nullable: true })
  uploadedBy: string | null;

  /** Null si el archivo traía varios días. */
  @Column('text', { nullable: true })
  date: string | null;

  @Column('int', { default: 0 })
  rowsRead: number;

  @Column('int', { default: 0 })
  created: number;

  @Column('int', { default: 0 })
  updated: number;

  @Column('int', { default: 0 })
  skipped: number;

  /** `[{ row, reason }]`: sin nombre ni documento del paciente. */
  @Column('jsonb', { nullable: true })
  errors: { row: number; reason: string }[] | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
