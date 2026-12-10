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
import { MediaKind } from '../interfaces/media-kind';

/** Una imagen o un video de la galería del negocio (SPEC-26), en Cloudinary. */
@Entity('business_media')
@Index(['businessId', 'kind'])
export class BusinessMedia {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  @Column({ type: 'enum', enum: MediaKind })
  kind: MediaKind;

  /** El recurso en Cloudinary, con su carpeta. */
  @Column('text')
  publicId: string;

  /** Imagen: `secure_url`. Video: la entrega para el TV (MP4, ≤ 1920). */
  @Column('text')
  url: string;

  /** Solo video: su primer cuadro en JPG. */
  @Column('text', { nullable: true })
  posterUrl: string | null;

  @Column('varchar', { length: 10 })
  format: string;

  @Column('int')
  width: number;

  @Column('int')
  height: number;

  @Column('int')
  bytes: number;

  @Column('real', { nullable: true })
  duration: number | null;

  @Column('varchar', { length: 120 })
  name: string;

  @Column('uuid', { nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
