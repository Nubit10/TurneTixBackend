import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { DeliveryStatus } from '../interfaces/delivery-status';

/** La entrega de un evento al webhook de una conexión, con sus intentos. */
@Entity('integration_deliveries')
@Index('integration_deliveries_unique', ['integrationId', 'eventId'], {
  unique: true,
})
@Index(['status', 'nextAttemptAt'])
@Index(['integrationId', 'createdAt'])
export class IntegrationDelivery {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  integrationId: string;

  @Column('text')
  eventId: string;

  @Column('text')
  eventType: string;

  @Column({
    type: 'enum',
    enum: DeliveryStatus,
    default: DeliveryStatus.PENDING,
  })
  status: DeliveryStatus;

  @Column('int', { default: 0 })
  attempts: number;

  @Column('timestamptz', { nullable: true })
  nextAttemptAt: Date | null;

  @Column('int', { nullable: true })
  lastStatusCode: number | null;

  @Column('text', { nullable: true })
  lastError: string | null;

  @Column('int', { nullable: true })
  lastMs: number | null;

  @Column('timestamptz', { nullable: true })
  deliveredAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
