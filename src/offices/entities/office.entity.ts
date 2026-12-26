import {
  BeforeInsert,
  BeforeUpdate,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { normalizedName } from '../../common/helpers/normalized-name';
import { Room } from '../../rooms/entities/room.entity';
import { Service } from '../../services/entities/service.entity';

export const OFFICE_NAME_UNIQUE = 'offices_business_name_unique';

/**
 * Un consultorio o ventanilla (monolito: `Modulo`). Su nombre es lo único que
 * tiene el paciente para saber a qué puerta entrar.
 */
@Entity('offices')
@Index(OFFICE_NAME_UNIQUE, ['businessId', 'nameKey'], { unique: true })
@Index('offices_business_external_key_unique', ['businessId', 'externalKey'], {
  unique: true,
})
@Index(['serviceId'])
@Index('offices_assigned_user_unique', ['assignedUserId'], { unique: true })
export class Office {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @Column('text')
  name: string;

  @Column('text')
  nameKey: string;

  /** Sin servicio = vale para cualquiera. Al borrar el servicio queda en null. */
  @Column('uuid', { nullable: true })
  serviceId: string | null;

  @ManyToOne(() => Service, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'serviceId' })
  service?: Service | null;

  @Column('bool', { default: true })
  isActive: boolean;

  /**
   * La SALA DE ESPERA desde la que llama a sus pacientes (SPEC-62): sale en los
   * televisores que muestran esa sala. Es obligatoria al crearlo en el panel;
   * null solo en los que crea la carga de la agenda, hasta que se les elija.
   * De la sala de una ventanilla de admisión depende además su fila (SPEC-36).
   */
  @Column('uuid', { nullable: true })
  roomId: string | null;

  @ManyToOne(() => Room, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'roomId' })
  room?: Room | null;

  /**
   * SPEC-44: la admisionista que atiende esta ventanilla. Una persona, una
   * ventanilla. Solo la usan las ventanillas de admisión.
   */
  @Column('uuid', { nullable: true })
  assignedUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'assignedUserId',
    foreignKeyConstraintName: 'offices_assigned_user_fk',
  })
  assignedUser?: User | null;

  /** Número en pantalla puesto A MANO (1–999). Manda sobre el del nombre. */
  @Column('int', { nullable: true })
  number: number | null;

  /**
   * SPEC-43: el nombre que ve y oye el paciente en lugar del número. Nunca
   * sirve para reconocerlo al cargar la agenda, y la carga no lo toca.
   */
  @Column('text', { nullable: true })
  screenName: string | null;

  /** Cómo lo nombra el reporte de citas. Solo lo escribe la carga (módulo 5). */
  @Column('text', { nullable: true })
  externalKey: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @BeforeInsert()
  @BeforeUpdate()
  normalizeFields() {
    if (this.name) {
      this.name = this.name.trim();
      this.nameKey = normalizedName(this.name);
    }
  }
}
