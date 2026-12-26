import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Office } from '../../offices/entities/office.entity';
import { DeskFunction } from './desk-function.entity';

/** Una función que hace una ventanilla (SPEC-63). */
@Entity('office_functions')
@Index('office_functions_function_idx', ['functionId'])
export class OfficeFunction {
  @PrimaryColumn('uuid', { primaryKeyConstraintName: 'office_functions_pk' })
  officeId: string;

  @PrimaryColumn('uuid', { primaryKeyConstraintName: 'office_functions_pk' })
  functionId: string;

  @ManyToOne(() => Office, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'officeId',
    foreignKeyConstraintName: 'office_functions_office_fk',
  })
  office?: Office;

  @ManyToOne(() => DeskFunction, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'functionId',
    foreignKeyConstraintName: 'office_functions_function_fk',
  })
  function?: DeskFunction;
}
