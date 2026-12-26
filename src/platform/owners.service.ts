import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, Not } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { signatureOf } from '../auth/helpers/business-scope';
import { hashPassword } from '../auth/helpers/passwords';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { BusinessesService } from '../businesses/businesses.service';
import type { BusinessAdminDto } from '../businesses/dto/create-business.dto';
import type { Business } from '../businesses/entities/business.entity';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import type { SecurityEventNote } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { creationNote, editNotes } from '../users/helpers/account-audit';
import { Organization } from './entities/organization.entity';

interface OwnerChanges {
  fullName?: string;
  username?: string;
  password?: string;
  isActive?: boolean;
}

/**
 * La cuenta del dueño de una institución (SPEC-65, reglas 25 a 30). Va aparte
 * de `UsersService` porque no es personal de una sede: no administra ninguna, y
 * los administradores no la ven ni la cambian.
 */
@Injectable()
export class OwnersService {
  private readonly logger = new Logger(OwnersService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** El dueño de la institución de esa sede. Devuelve su id. */
  async create(
    actor: AuthenticatedUser,
    site: Business,
    person: BusinessAdminDto,
    ip: string | null,
  ): Promise<string> {
    const m = this.dataSource.manager;
    const client = site.organizationId
      ? await m.findOneBy(Organization, { id: site.organizationId })
      : null;
    if (!client)
      throw new BadRequestException(
        'Esa sede todavía no es de ningún cliente.',
      );
    await this.ensureUsernameFree(person.username);
    // Su cuenta vive en la principal: la única que nunca se apaga sola.
    const home = client.mainSiteId ?? site.id;
    try {
      const owner = await BusinessesService.createOwner(
        m,
        client.id,
        home,
        person,
      );
      await this.record(actor, home, [creationNote(owner)], ip);
      return owner.id;
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    { fullName, username, password, isActive }: OwnerChanges,
    ip: string | null,
  ) {
    const m = this.dataSource.manager;
    const owner = await m.findOneBy(User, { id, role: UserRole.OWNER });
    if (!owner) throw new NotFoundException('La cuenta indicada no existe.');
    const before = { ...owner };
    if (username !== undefined) await this.ensureUsernameFree(username, id);
    Object.assign(owner, {
      fullName: fullName ?? owner.fullName,
      username: username ?? owner.username,
      isActive: isActive ?? owner.isActive,
    });
    if (password !== undefined) {
      owner.password = await hashPassword(password);
      // Las sesiones abiertas de esa cuenta dejan de valer.
      owner.credentialsVersion++;
    }
    try {
      await m.save(owner);
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
    await this.record(
      actor,
      owner.businessId,
      editNotes(before, owner, password !== undefined),
      ip,
    );
  }

  private async ensureUsernameFree(username: string, exceptId?: string) {
    const taken = await this.dataSource.manager.existsBy(User, {
      username: username.trim().toLowerCase(),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken)
      throw new BadRequestException({
        statusCode: 400,
        field: 'username',
        message: 'Ese usuario ya está en uso. Elige otro.',
      });
  }

  private record(
    actor: AuthenticatedUser,
    businessId: string | null,
    notes: SecurityEventNote[],
    ip: string | null,
  ) {
    return this.securityEvents.recordMany(notes, {
      ...signatureOf(actor, ip),
      businessId,
    });
  }
}
