import {
  BeforeInsert,
  BeforeUpdate,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Organization } from '../../platform/entities/organization.entity';

/** Un negocio (antes "el hospital"). Todo dato de dominio cuelga de uno. */
@Entity('businesses')
export class Business {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('text')
  name: string;

  /** Código corto con el que el personal y los equipos entran (D3). */
  @Column('text', { unique: true })
  code: string;

  @Column('text', { default: 'America/Bogota' })
  timeZone: string;

  /** Dónde queda (SPEC-55): el soporte dice desde qué municipio escriben. */
  @Column('text', { nullable: true })
  city: string | null;

  @Column('text', { nullable: true })
  department: string | null;

  /** El cliente al que pertenece (SPEC-56): cada negocio es una de sus sedes. */
  @Index()
  @Column('uuid', { nullable: true })
  organizationId: string | null;

  @ManyToOne(() => Organization, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organizationId' })
  organization?: Organization | null;

  /** Televisores que paga esta sede. Solo pone tope si el cliente tiene plan. */
  @Column('int', { default: 1 })
  contractedScreens: number;

  @Column('bool', { default: true })
  isActive: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @BeforeInsert()
  @BeforeUpdate()
  normalizeFields() {
    if (this.name) this.name = this.name.trim();
    if (this.city !== undefined) this.city = this.city?.trim() || null;
    if (this.department !== undefined)
      this.department = this.department?.trim() || null;
    if (this.code) this.code = this.code.toLowerCase().trim();
  }
}
