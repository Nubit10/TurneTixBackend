import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import { normalizedName } from '../common/helpers/normalized-name';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import {
  IMPORT_FORMAT_NAME_UNIQUE,
  ImportFormat,
} from './entities/import-format.entity';
import { ReportFormat } from './interfaces/import-format';

const NOT_FOUND = 'Ese formato no existe.';

/** Los formatos de carga que configuró cada negocio (SPEC-49). */
@Injectable()
export class ImportFormatsService {
  constructor(
    @InjectRepository(ImportFormat)
    private readonly formatRepository: Repository<ImportFormat>,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async list(user: AuthenticatedUser) {
    const formats = await this.formatRepository.find({
      where: { businessId: requireBusiness(user) },
      order: { name: 'ASC' },
    });
    return formats.map(toPublicFormat);
  }

  /** Para leer un archivo: el más reciente primero (gana el empate). */
  ofBusiness(businessId: string): Promise<ReportFormat[]> {
    return this.formatRepository.find({
      where: { businessId },
      order: { updatedAt: 'DESC' },
    });
  }

  /** El del mismo nombre se actualiza; si no, es nuevo. */
  async save(
    user: AuthenticatedUser,
    format: ReportFormat,
    ip: string | null,
  ): Promise<void> {
    const businessId = requireBusiness(user);
    try {
      await this.write(businessId, user.id, format);
    } catch (error) {
      // Otra carga lo guardó a la vez: la segunda vuelta lo encuentra.
      if (!isUniqueViolation(error, IMPORT_FORMAT_NAME_UNIQUE)) throw error;
      await this.write(businessId, user.id, format);
    }
    await this.record(user, ip, { saved: format.name });
  }

  async remove(
    user: AuthenticatedUser,
    id: string,
    ip: string | null,
  ): Promise<void> {
    const format = await this.formatRepository.findOneBy({
      id,
      businessId: requireBusiness(user),
    });
    if (!format) throw new NotFoundException(NOT_FOUND);
    await this.formatRepository.delete({ id: format.id });
    await this.record(user, ip, { removed: format.name });
  }

  private async write(
    businessId: string,
    createdBy: string,
    { name, columns, dateOrder, nameOrder }: ReportFormat,
  ) {
    const existing = await this.formatRepository.findOneBy({
      businessId,
      nameKey: normalizedName(name),
    });
    await this.formatRepository.save(
      this.formatRepository.create({
        ...(existing ?? { businessId, createdBy }),
        name,
        columns,
        dateOrder,
        nameOrder,
      }),
    );
  }

  private record(
    user: AuthenticatedUser,
    ip: string | null,
    detail: Record<string, string>,
  ) {
    return this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.CONFIGURACION_ACTUALIZADA,
      success: true,
      identifier: 'formatos de carga',
      detail,
    });
  }
}

function toPublicFormat(format: ImportFormat) {
  return {
    id: format.id,
    name: format.name,
    columns: format.columns,
    dateOrder: format.dateOrder,
    nameOrder: format.nameOrder,
    updatedAt: format.updatedAt.toISOString(),
  };
}
