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

  @Column({ type: 'enum', enum: UserRole, default: UserRole.OPERATOR })
  role: UserRole;

  @Column('text', { nullable: true })
  area: string | null;

  @Column('bool', { default: true })
  isActive: boolean;

  /**
   * Llaves de sección permitidas a un OPERATOR. Null = las de su rol.
   * Se ignora para ADMIN, que ve todo.
   */
  @Column('text', { array: true, nullable: true })
  sections: string[] | null;

  /** Sube con cada cambio de contraseña: los tokens anteriores dejan de valer. */
  @Column('int', { default: 0 })
  credentialsVersion: number;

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
