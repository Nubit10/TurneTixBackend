import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Room } from '../../rooms/entities/room.entity';
import { User } from './user.entity';

/**
 * Una admisión (sala) a la que ese portero puede mandar personas (SPEC-47).
 * Sin ninguna, puede mandar a todas. Se va con el usuario o con la sala.
 */
@Entity('user_admission_rooms')
@Index(['roomId'])
export class UserAdmissionRoom {
  @PrimaryColumn('uuid')
  userId: string;

  @PrimaryColumn('uuid')
  roomId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'userId' })
  user?: User;

  @ManyToOne(() => Room, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'roomId' })
  room?: Room;
}
