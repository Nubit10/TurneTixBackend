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
import { Office } from './office.entity';

/**
 * Otra forma en que el reporte escribe un consultorio que ya existe
 * (monolito: `AliasConsultorio`). Solo lo escribe la carga (SPEC-10).
 */
@Entity('office_aliases')
@Index('office_aliases_business_key_unique', ['businessId', 'externalKey'], {
  unique: true,
})
@Index(['officeId'])
export class OfficeAlias {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @ManyToOne(() => Business, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'businessId' })
  business?: Business;

  @Column('text')
  externalKey: string;

  @Column('uuid')
  officeId: string;

  @ManyToOne(() => Office, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'officeId' })
  office?: Office;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
