import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Professional } from '../../professionals/entities/professional.entity';
import type { PinFormat } from '../helpers/pin';

/**
 * Dos médicos nunca comparten huella (SPEC-37): la del PIN nuevo no lleva
 * negocio (única en la plataforma); la del viejo sí, y tampoco se repite.
 */
export const PIN_UNIQUE = 'professional_pins_fingerprint_unique';

/**
 * El PIN de un médico (SPEC-14; monolito: `PinProfesional`). La huella es lo
 * único que valida la entrada; la copia cifrada solo sirve para volver a
 * dictarlo.
 */
@Entity('professional_pins')
@Index(PIN_UNIQUE, ['fingerprint'], { unique: true })
@Index(['businessId'])
export class ProfessionalPin {
  @PrimaryColumn('uuid')
  professionalId: string;

  @OneToOne(() => Professional, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'professionalId' })
  professional?: Professional;

  @Column('uuid')
  businessId: string;

  @Column('text')
  fingerprint: string;

  @Column('text')
  encrypted: string;

  /** `v1` = 6 dígitos con el código del negocio (transición, D2); `v2` = `AAA-999999`. */
  @Column({ type: 'enum', enum: ['v1', 'v2'], default: 'v1' })
  format: PinFormat;

  @Column('bool', { default: true })
  isActive: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
