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

/** Dos médicos del mismo negocio no comparten PIN. */
export const PIN_OF_BUSINESS = 'professional_pins_business_fingerprint_unique';

/**
 * El PIN de un médico (SPEC-14; monolito: `PinProfesional`). La huella es lo
 * único que valida la entrada; la copia cifrada solo sirve para volver a
 * dictarlo.
 */
@Entity('professional_pins')
@Index(PIN_OF_BUSINESS, ['businessId', 'fingerprint'], { unique: true })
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

  @Column('bool', { default: true })
  isActive: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
