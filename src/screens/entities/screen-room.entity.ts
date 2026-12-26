import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Room } from '../../rooms/entities/room.entity';
import { Screen } from './screen.entity';

/** Una sala de espera que muestra un televisor, de su mismo piso (SPEC-62). */
@Entity('screen_rooms')
export class ScreenRoom {
  @PrimaryColumn('uuid', { primaryKeyConstraintName: 'screen_rooms_pk' })
  screenId: string;

  @PrimaryColumn('uuid', { primaryKeyConstraintName: 'screen_rooms_pk' })
  roomId: string;

  @ManyToOne(() => Screen, (s) => s.rooms, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'screenId',
    foreignKeyConstraintName: 'screen_rooms_screen_fk',
  })
  screen?: Screen;

  @ManyToOne(() => Room, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'roomId',
    foreignKeyConstraintName: 'screen_rooms_room_fk',
  })
  room?: Room;
}
