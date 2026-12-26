import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';
import { User } from './user.entity';

/**
 * Una sede que ese administrador lleva ADEMÁS de la suya (SPEC-65). La suya es
 * `users.businessId` y no se repite aquí; quien lleva todas tiene
 * `users.organizationId` y ninguna fila.
 */
@Entity('user_sites')
@Index('user_sites_business_idx', ['businessId'])
export class UserSite {
  @PrimaryColumn('uuid')
  userId: string;

  @PrimaryColumn('uuid')
  businessId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'userId' })
  user?: User;

  @ManyToOne(() => Business, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'businessId' })
  business?: Business;
}
