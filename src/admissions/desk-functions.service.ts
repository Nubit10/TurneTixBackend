import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { normalizedName } from '../common/helpers/normalized-name';
import {
  EVENTS,
  type SecurityEventType,
} from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { DesksService } from './desks.service';
import {
  DESK_FUNCTION_NAME_UNIQUE,
  DeskFunction,
} from './entities/desk-function.entity';
import { OfficeFunction } from './entities/office-function.entity';
import {
  FUNCTION_NOT_FOUND,
  FUNCTION_TAKEN,
  MAX_FUNCTIONS,
  TOO_MANY_FUNCTIONS,
} from './helpers/desk-functions';

export interface DeskFunctionRow {
  id: string;
  name: string;
  /** Cuántas ventanillas activas la tienen. */
  desks: number;
}

/** EL CATÁLOGO DE FUNCIONES de las ventanillas (SPEC-63). */
@Injectable()
export class DeskFunctionsService {
  private readonly logger = new Logger(DeskFunctionsService.name);

  constructor(
    @InjectRepository(DeskFunction)
    private readonly functions: Repository<DeskFunction>,
    @InjectRepository(OfficeFunction)
    private readonly links: Repository<OfficeFunction>,
    private readonly desks: DesksService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async list(user: AuthenticatedUser): Promise<DeskFunctionRow[]> {
    const businessId = requireBusiness(user);
    const [functions, links] = await Promise.all([
      this.functions.findBy({ businessId }),
      this.links.findBy({
        function: { businessId },
        office: { isActive: true },
      }),
    ]);
    return functions
      .sort((a, b) => a.name.localeCompare(b.name, 'es'))
      .map((f) => ({
        id: f.id,
        name: f.name,
        desks: links.filter((l) => l.functionId === f.id).length,
      }));
  }

  async create(
    user: AuthenticatedUser,
    name: string,
    ip: string | null,
  ): Promise<DeskFunctionRow> {
    const businessId = requireBusiness(user);
    if ((await this.functions.countBy({ businessId })) >= MAX_FUNCTIONS)
      throw new BadRequestException(TOO_MANY_FUNCTIONS);
    await this.ensureFree(businessId, name);
    const saved = await this.save(
      this.functions.create({
        businessId,
        name,
        nameKey: normalizedName(name),
      }),
    );
    await this.record(user, ip, EVENTS.FUNCION_CREADA, name, {
      funcionId: saved.id,
    });
    return { id: saved.id, name: saved.name, desks: 0 };
  }

  async rename(
    user: AuthenticatedUser,
    id: string,
    name: string,
    ip: string | null,
  ): Promise<DeskFunctionRow> {
    const businessId = requireBusiness(user);
    const current = await this.functionOf(businessId, id);
    const before = current.name;
    await this.ensureFree(businessId, name, id);
    await this.save(
      Object.assign(current, { name, nameKey: normalizedName(name) }),
    );
    const rooms = await this.roomsWith(id);
    await this.desks.changed(businessId, rooms);
    await this.record(user, ip, EVENTS.FUNCION_ACTUALIZADA, name, {
      funcionId: id,
      antes: before,
    });
    const desks = await this.links.countBy({
      functionId: id,
      office: { isActive: true },
    });
    return { id, name, desks };
  }

  /** Nunca se bloquea: las ventanillas que la tenían siguen sin ella (regla 6). */
  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const { name } = await this.functionOf(businessId, id);
    const rooms = await this.roomsWith(id);
    await this.functions.delete({ id, businessId });
    await this.desks.changed(businessId, rooms);
    await this.record(user, ip, EVENTS.FUNCION_BORRADA, name, {
      funcionId: id,
    });
    return { ok: true };
  }

  private async functionOf(businessId: string, id: string) {
    const found = await this.functions.findOneBy({ id, businessId });
    if (!found) throw new NotFoundException(FUNCTION_NOT_FOUND);
    return found;
  }

  private async ensureFree(
    businessId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await this.functions.existsBy({
      businessId,
      nameKey: normalizedName(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(FUNCTION_TAKEN(name));
  }

  private async save(row: DeskFunction) {
    try {
      return await this.functions.save(row);
    } catch (error) {
      const db = error as { code?: string; constraint?: string };
      if (db?.code === '23505' && db.constraint === DESK_FUNCTION_NAME_UNIQUE)
        throw new BadRequestException(FUNCTION_TAKEN(row.name));
      handleDBErrors(error, this.logger);
    }
  }

  /** Las salas de las ventanillas que la hacen: se repintan. */
  private async roomsWith(functionId: string) {
    const links = await this.links.find({
      where: { functionId },
      relations: { office: true },
    });
    return [
      ...new Set(
        links.flatMap((l) => (l.office?.roomId ? [l.office.roomId] : [])),
      ),
    ];
  }

  private async record(
    user: AuthenticatedUser,
    ip: string | null,
    type: SecurityEventType,
    identifier: string,
    detail: Record<string, unknown>,
  ) {
    try {
      await this.securityEvents.record({
        ...signatureOf(user, ip),
        type,
        success: true,
        identifier,
        detail,
      });
    } catch {
      // La acción ya quedó hecha: el apunte no la tumba.
    }
  }
}
