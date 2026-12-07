import {
  BeforeInsert,
  BeforeUpdate,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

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
    if (this.code) this.code = this.code.toLowerCase().trim();
  }
}
