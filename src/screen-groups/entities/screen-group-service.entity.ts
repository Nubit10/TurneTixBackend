import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Service } from '../../services/entities/service.entity';
import { ScreenGroup } from './screen-group.entity';

/**
 * Qué cubre un grupo de UN servicio (monolito: `GrupoTvServicio`). El servicio
 * cubierto no se borra (RESTRICT).
 */
@Entity('screen_group_services')
@Index(['serviceId'])
export class ScreenGroupService {
  @PrimaryColumn('uuid')
  groupId: string;

  @PrimaryColumn('uuid')
  serviceId: string;

  @ManyToOne(() => ScreenGroup, (g) => g.services, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'groupId' })
  group?: ScreenGroup;

  @ManyToOne(() => Service, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'serviceId' })
  service?: Service;

  /** El servicio entero: programas y especialidades presentes y futuros. */
  @Column('boolean', { default: false })
  all: boolean;

  /** Los médicos del servicio sin programa NI especialidad vigentes. */
  @Column('boolean', { default: false })
  generalConsultation: boolean;
}
