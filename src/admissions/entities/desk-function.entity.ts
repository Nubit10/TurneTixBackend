import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const DESK_FUNCTION_NAME_UNIQUE = 'desk_functions_business_name_unique';

/**
 * Lo que hace una ventanilla (SPEC-63): "Reclamar resultados", "Agendar
 * citas". Es un catálogo del negocio; cada ventanilla marca las suyas.
 */
@Entity('desk_functions')
@Index(DESK_FUNCTION_NAME_UNIQUE, ['businessId', 'nameKey'], { unique: true })
export class DeskFunction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  businessId: string;

  @Column('text')
  name: string;

  @Column('text')
  nameKey: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
