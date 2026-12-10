import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';

/**
 * El logo de un negocio (SPEC-24): la imagen vive en Cloudinary; aquí, cuál
 * es. Uno por negocio.
 */
@Entity('business_logos')
export class BusinessLogo {
  @PrimaryColumn('uuid')
  businessId: string;

  @OneToOne(() => Business, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  /** El recurso en Cloudinary, con su carpeta. */
  @Column('text')
  publicId: string;

  /** `secure_url`: lleva la versión, cambia con cada logo. */
  @Column('text')
  url: string;

  @Column('varchar', { length: 10 })
  format: string;

  @Column('int')
  width: number;

  @Column('int')
  height: number;

  @Column('int')
  bytes: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
