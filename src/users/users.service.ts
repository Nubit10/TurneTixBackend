import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { hashPassword } from '../auth/helpers/passwords';
import { toPublicUser } from '../auth/helpers/public-user';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { PaginationDto } from '../common/dtos/pagination.dto';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { SecurityEventSignature } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import {
  creationNote,
  editNotes,
  rejectedCreationNote,
  rejectedEditNote,
  rejectedRenameNote,
} from './helpers/account-audit';
import {
  Actor,
  checkCreate,
  checkKeepsAnAdmin,
  checkUpdate,
  Rejection,
} from './helpers/permission-policy';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async findAll(businessId: string, { limit = 50, offset = 0 }: PaginationDto) {
    const users = await this.userRepository.find({
      where: { businessId },
      order: { fullName: 'ASC' },
      take: limit,
      skip: offset,
    });
    return users.map(toPublicUser);
  }

  async findOne(businessId: string, id: string) {
    return toPublicUser(await this.findInBusiness(businessId, id));
  }

  async create(
    actor: AuthenticatedUser,
    dto: CreateUserDto,
    ip: string | null,
  ) {
    const businessId = this.requireBusiness(actor);
    const sections =
      dto.role === UserRole.ADMIN ? null : (dto.sections ?? null);

    const signature = this.signature(actor, ip);
    const rejection = checkCreate(this.toActor(actor), {
      role: dto.role,
      sections,
    });
    if (rejection) {
      await this.securityEvents.recordMany(
        [rejectedCreationNote(dto.username, dto.role, rejection.reason)],
        signature,
      );
      this.throwIfRejected(rejection);
    }
    await this.ensureUsernameFree(dto.username);

    try {
      const user = this.userRepository.create({
        businessId,
        fullName: dto.fullName,
        username: dto.username,
        role: dto.role,
        area: dto.area ?? null,
        sections,
        password: await hashPassword(dto.password),
      });
      await this.userRepository.save(user);
      await this.securityEvents.recordMany([creationNote(user)], signature);
      return toPublicUser(user);
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateUserDto,
    ip: string | null,
  ) {
    const businessId = this.requireBusiness(actor);
    const target = await this.findInBusiness(businessId, id);

    const resultingRole = dto.role ?? target.role;
    // Para un ADMIN las secciones no aplican: se guardan como null.
    const sections =
      resultingRole === UserRole.ADMIN
        ? dto.role === UserRole.ADMIN
          ? null
          : undefined
        : dto.sections;
    const change = {
      role: dto.role,
      sections,
      password: dto.password,
      isActive: dto.isActive,
    };

    const signature = this.signature(actor, ip);
    const accounts = await this.userRepository.find({ where: { businessId } });
    const rejection =
      checkUpdate(this.toActor(actor), target, change) ??
      checkKeepsAnAdmin(target, change, accounts);
    if (rejection) {
      await this.securityEvents.recordMany(
        [rejectedEditNote(target, rejection.reason)],
        signature,
      );
      this.throwIfRejected(rejection);
    }

    if (
      dto.username !== undefined &&
      dto.username.trim().toLowerCase() !== target.username
    ) {
      try {
        await this.ensureUsernameFree(dto.username, target.id);
      } catch (error) {
        if (error instanceof BadRequestException) {
          await this.securityEvents.recordMany(
            [rejectedRenameNote(target, dto.username, error.message)],
            signature,
          );
        }
        throw error;
      }
    }

    const before = { ...target };
    const passwordChanged = dto.password !== undefined;

    if (dto.fullName !== undefined) target.fullName = dto.fullName;
    if (dto.username !== undefined) target.username = dto.username;
    if (dto.area !== undefined) target.area = dto.area;
    if (dto.role !== undefined) target.role = dto.role;
    if (sections !== undefined) target.sections = sections;
    if (dto.isActive !== undefined) target.isActive = dto.isActive;
    if (dto.password !== undefined) {
      target.password = await hashPassword(dto.password);
      // Las sesiones abiertas de esa cuenta dejan de valer.
      target.credentialsVersion++;
    }

    try {
      await this.userRepository.save(target);
      await this.securityEvents.recordMany(
        editNotes(before, target, passwordChanged),
        signature,
      );
      return toPublicUser(target);
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
  }

  /** Un id de otro negocio responde 404, no 403: no se delata que existe. */
  private async findInBusiness(businessId: string, id: string) {
    const user = await this.userRepository.findOneBy({ id, businessId });
    if (!user) throw new NotFoundException('El usuario indicado no existe.');
    return user;
  }

  /** El usuario es único en TODA la plataforma (SPEC-02 v3), no solo en el negocio. */
  private async ensureUsernameFree(username: string, exceptId?: string) {
    const taken = await this.userRepository.existsBy({
      username: username.trim().toLowerCase(),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) {
      throw new BadRequestException(
        'Ese nombre de usuario ya está en uso. Elige otro.',
      );
    }
  }

  private requireBusiness(actor: AuthenticatedUser): string {
    if (!actor.businessId)
      throw new ForbiddenException('Esta acción es de un negocio.');
    return actor.businessId;
  }

  /** Quién hizo la acción, desde dónde y en qué negocio. */
  private signature(
    actor: AuthenticatedUser,
    ip: string | null,
  ): SecurityEventSignature {
    return {
      businessId: actor.businessId,
      userId: actor.id,
      userName: actor.fullName,
      ip,
    };
  }

  private toActor(user: AuthenticatedUser): Actor {
    return { id: user.id, role: user.role, sections: user.sections };
  }

  private throwIfRejected(rejection: Rejection | null) {
    if (!rejection) return;
    throw rejection.status === 403
      ? new ForbiddenException(rejection.reason)
      : new BadRequestException(rejection.reason);
  }
}
