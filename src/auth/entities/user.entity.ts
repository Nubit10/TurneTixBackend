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
import { Business } from '../../businesses/entities/business.entity';
import { Organization } from '../../platform/entities/organization.entity';
import { Room } from '../../rooms/entities/room.entity';
import { UserRole } from '../interfaces/user-role';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Null solo para SUPER_ADMIN. */
  @Column('uuid', { nullable: true })
  businessId: string | null;

  @ManyToOne(() => Business, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'businessId' })
  business?: Business | null;

  /**
   * SPEC-65: en un ADMIN, que lleva TODAS las sedes de ese cliente, también las
   * que se abran después; quien lleva algunas las tiene en `user_sites`. En un
   * OWNER, de qué cliente es dueño: no le da ninguna sede.
   */
  @Column('uuid', { nullable: true })
  organizationId: string | null;

  @ManyToOne(() => Organization, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organizationId' })
  organization?: Organization | null;

  @Column('text')
  fullName: string;

  /**
   * Nombre de entrada, en minúsculas. ÚNICO EN TODA LA PLATAFORMA (SPEC-02 v3):
   * el login no pide negocio, así que el usuario solo tiene que identificarlo.
   */
  @Column('text', { unique: true })
  username: string;

  @Column('text', { select: false })
  password?: string;

  @Column({ type: 'enum', enum: UserRole, default: UserRole.ADMISSIONS })
  role: UserRole;

  @Column('text', { nullable: true })
  area: string | null;

  /**
   * SPEC-36: la sala donde opera (admisionista y portero). Null = sin sala
   * fija. Para un administrador, siempre null.
   */
  @Column('uuid', { nullable: true })
  roomId: string | null;

  @ManyToOne(() => Room, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'roomId' })
  room?: Room | null;

  @Column('bool', { default: true })
  isActive: boolean;

  /**
   * Llaves de sección permitidas a una admisionista (SPEC-36). Null = las de su rol.
   * Se ignora para ADMIN, que ve todo.
   */
  @Column('text', { array: true, nullable: true })
  sections: string[] | null;

  /** Sube con cada cambio de contraseña: los tokens anteriores dejan de valer. */
  @Column('int', { default: 0 })
  credentialsVersion: number;

  /** El último ingreso con contraseña (SPEC-56). */
  @Column('timestamptz', { nullable: true })
  lastLoginAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @BeforeInsert()
  @BeforeUpdate()
  normalizeFields() {
    if (this.username) this.username = this.username.toLowerCase().trim();
    if (this.fullName) this.fullName = this.fullName.trim();
  }
}
