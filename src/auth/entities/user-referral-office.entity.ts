import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Office } from '../../offices/entities/office.entity';
import { User } from './user.entity';

/**
 * Un consultorio al que esa admisionista puede enviar personas (SPEC-41).
 * Se va con el usuario o con el consultorio.
 */
@Entity('user_referral_offices')
@Index(['officeId'])
export class UserReferralOffice {
  @PrimaryColumn('uuid')
  userId: string;

  @PrimaryColumn('uuid')
  officeId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'userId' })
  user?: User;

  @ManyToOne(() => Office, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'officeId' })
  office?: Office;
}
