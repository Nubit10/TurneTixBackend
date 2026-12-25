import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  EntityManager,
  type FindOptionsWhere,
  In,
  IsNull,
  Not,
  Repository,
} from 'typeorm';
import { searchText } from '../appointments/helpers/schedule';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { PushService } from '../push/push.service';
import {
  personKey,
  PLATFORM_CHANNEL,
  SUPPORT_PERSON,
  type SupportChange,
} from '../realtime/interfaces/realtime-event';
import { RealtimeService } from '../realtime/realtime.service';
import type {
  ListMySupportTicketsDto,
  ListSupportTicketsDto,
} from './dto/list-support-tickets.dto';
import type { CreateSupportTicketDto } from './dto/support-ticket.dto';
import { SupportMessage } from './entities/support-message.entity';
import { SupportTicket } from './entities/support-ticket.entity';
import { nextPreview, SUPPORT_LIMITS } from './helpers/support-files';
import { greetingText, isNewDay } from './helpers/support-greeting';
import { closedText } from './helpers/support-hours';
import {
  messageView,
  stateOf,
  type SupportViewer,
  ticketView,
} from './helpers/support-view';
import { ticketNotice } from './helpers/ticket-notice';
import type { SupportRequester } from './interfaces/support-requester';
import { SupportStatus } from './interfaces/support-status';
import {
  type IncomingSupportFile,
  type StoredSupportFile,
  SupportFilesService,
} from './support-files.service';
import { SupportHoursService } from './support-hours.service';

/** Lo que se escribe: con texto, con archivo, o con los dos. */
export interface SupportDraft {
  text: string;
  file?: IncomingSupportFile;
}

interface Author {
  fromSupport: boolean;
  name: string;
}

const NOT_FOUND = 'Ese ticket no existe.';
const FILE_NOT_FOUND = 'Ese archivo ya no está disponible.';
const CLOSED = 'Este ticket ya está cerrado. Si necesitas algo más, abre otro.';
export const SUPPORT_PAUSED = 'support_paused';
export const SUPPORT_OFF_HOURS = 'support_off_hours';
const PAGE = 30;
const MAX_PAGE = 100;

const ACCENTED = 'ÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑáàäâéèëêíìïîóòöôúùüûñ';
const PLAIN = 'AAAAEEEEIIIIOOOOUUUUNaaaaeeeeiiiioooouuuun';
/** Dónde busca el dueño, sin tildes ni mayúsculas (como en Citas). */
const SEARCHED = `lower(translate(concat_ws(' ', o.name, b.name, b.city, b.department, t."requesterName", '#' || t.number), '${ACCENTED}', '${PLAIN}'))`;

/** El soporte técnico (SPEC-55): tickets entre las personas de un negocio y el dueño. */
@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(
    @InjectRepository(SupportTicket)
    private readonly tickets: Repository<SupportTicket>,
    @InjectRepository(SupportMessage)
    private readonly messages: Repository<SupportMessage>,
    private readonly files: SupportFilesService,
    private readonly hours: SupportHoursService,
    private readonly realtime: RealtimeService,
    private readonly push: PushService,
  ) {}

  // --- Quien pide ayuda ---

  /**
   * Cuántas respuestas sin leer tiene: es el número del botón «Soporte». Con
   * `open` en 0, su pantalla no vuelve a preguntar.
   */
  async mySummary(requester: SupportRequester) {
    const mine = ownedBy(requester);
    const [schedule, unread, open] = await Promise.all([
      this.hours.schedule(),
      this.tickets.sum('unreadByRequester', mine),
      this.tickets.countBy({ ...mine, status: SupportStatus.OPEN }),
    ]);
    return { schedule, unread: unread ?? 0, open };
  }

  async myTickets(requester: SupportRequester, query: ListMySupportTicketsDto) {
    const schedule = await this.hours.schedule();
    const [items, total] = await this.tickets.findAndCount({
      where: query.scope === 'all' ? visibleTo(requester) : ownedBy(requester),
      relations: { business: { organization: true } },
      order: { status: 'ASC', lastMessageAt: 'DESC' },
      ...pageOf(query),
    });
    return {
      schedule,
      limits: SUPPORT_LIMITS,
      total,
      items: items.map((t) =>
        ticketView(t, schedule.attending, viewerOf(requester, t)),
      ),
    };
  }

  async open(
    requester: SupportRequester,
    { topic, text }: CreateSupportTicketDto,
    file?: IncomingSupportFile,
  ) {
    const schedule = await this.assertReceiving();
    const open = await this.tickets.countBy({
      ...ownedBy(requester),
      status: SupportStatus.OPEN,
    });
    if (open >= SUPPORT_LIMITS.openTicketsPerPerson)
      throw new ConflictException(
        `Ya tienes ${open} tickets abiertos. Escribe en uno de ellos o espera a que se resuelvan.`,
      );
    const stored = await this.prepare({ text, file });
    const ticket = await this.keepingFile(stored, () =>
      this.tickets.manager.transaction(async (m) => {
        const created = await m.save(
          m.create(SupportTicket, {
            businessId: requester.businessId,
            userId: requester.userId,
            professionalId: requester.professionalId,
            requesterName: requester.name.slice(0, 160),
            requesterRole: requester.role,
            topic,
            lastMessageAt: new Date(),
          }),
        );
        await write(
          m,
          created,
          { fromSupport: false, name: requester.name },
          text,
          stored,
        );
        await greet(m, created, greetingText(schedule));
        return created;
      }),
    );
    this.announce(ticket, 'created');
    void this.notifyOwner(ticket.id, true);
    return this.myTicket(requester, ticket.id);
  }

  async myTicket(requester: SupportRequester, id: string) {
    const ticket = await this.find(id, visibleTo(requester));
    return this.detail(ticket, viewerOf(requester, ticket));
  }

  async ask(requester: SupportRequester, id: string, draft: SupportDraft) {
    const ticket = await this.find(id, visibleTo(requester));
    if (viewerOf(requester, ticket) === 'admin')
      throw new ForbiddenException(
        'Este ticket lo abrió otra persona: puedes leerlo, pero no escribir en él. Abre uno tuyo.',
      );
    // El dueño decidió seguir los de prioridad: su conversación no se corta.
    const schedule = ticket.isPriority
      ? await this.hours.schedule()
      : await this.assertReceiving();
    const greeting =
      schedule.attending && isNewDay(ticket.lastMessageAt)
        ? greetingText(schedule)
        : null;
    await this.append(
      id,
      { fromSupport: false, name: requester.name },
      draft,
      greeting,
    );
    this.announce(ticket, 'asked');
    // Varios mensajes seguidos: un solo aviso hasta que el dueño lo lea.
    if (ticket.unreadBySupport === 0) void this.notifyOwner(id, false);
    return this.myTicket(requester, id);
  }

  async readMine(requester: SupportRequester, id: string) {
    const ticket = await this.find(id, visibleTo(requester));
    if (viewerOf(requester, ticket) === 'requester' && ticket.unreadByRequester)
      await this.tickets.update({ id }, { unreadByRequester: 0 });
  }

  /** «Escribiendo…», para el dueño. Sin guardar nada. */
  async typing(requester: SupportRequester, id: string) {
    const ticket = await this.find(id, ownedBy(requester));
    this.showTyping(PLATFORM_CHANNEL, ticket);
  }

  myFile(requester: SupportRequester, messageId: string) {
    return this.file(messageId, visibleTo(requester));
  }

  // --- El dueño ---

  async summary() {
    const row = await this.tickets
      .createQueryBuilder('t')
      .select('COUNT(*)', 'open')
      .addSelect('COALESCE(SUM(t."unreadBySupport"), 0)', 'unread')
      .where('t.status = :status', { status: SupportStatus.OPEN })
      .getRawOne<{ open: string; unread: string }>();
    return {
      schedule: await this.hours.schedule(),
      open: Number(row?.open ?? 0),
      unread: Number(row?.unread ?? 0),
    };
  }

  /** Primero los que tienen prioridad; después, por el último mensaje. */
  async list(query: ListSupportTicketsDto) {
    const schedule = await this.hours.schedule();
    const status = query.status ?? SupportStatus.OPEN;
    const { take, skip } = pageOf(query);
    const found = this.tickets
      .createQueryBuilder('t')
      .innerJoinAndSelect('t.business', 'b')
      .leftJoinAndSelect('b.organization', 'o')
      .where('t.status = :status', { status });
    // Cada palabra por su lado: «chinu portero ana» también encuentra.
    searchText(query.q ?? '')
      .split(' ')
      .filter(Boolean)
      .forEach((word, i) =>
        found.andWhere(`position(:w${i} in ${SEARCHED}) > 0`, {
          [`w${i}`]: word,
        }),
      );
    if (status === SupportStatus.OPEN) found.orderBy('t.isPriority', 'DESC');
    const [items, total] = await found
      .addOrderBy('t.lastMessageAt', 'DESC')
      .limit(take)
      .offset(skip)
      .getManyAndCount();
    return {
      schedule,
      limits: SUPPORT_LIMITS,
      total,
      items: items.map((t) => ticketView(t, schedule.attending, 'support')),
    };
  }

  async ticket(id: string) {
    return this.detail(await this.find(id), 'support');
  }

  async answer(user: AuthenticatedUser, id: string, draft: SupportDraft) {
    const ticket = await this.find(id);
    if (stateOf(ticket, (await this.hours.schedule()).attending) === 'paused')
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: SUPPORT_PAUSED,
        message:
          'La jornada de soporte terminó y este ticket está en pausa. Para seguir atendiéndolo, márcalo con prioridad.',
      });
    await this.append(id, { fromSupport: true, name: user.fullName }, draft);
    this.announce(ticket, 'answered');
    return this.ticket(id);
  }

  async ownerTyping(id: string) {
    const ticket = await this.find(id);
    this.showTyping(ticket.businessId, ticket);
  }

  async readByOwner(id: string) {
    const { affected } = await this.tickets.update(
      { id },
      { unreadBySupport: 0 },
    );
    if (!affected) throw new NotFoundException(NOT_FOUND);
  }

  async setPriority(id: string, isPriority: boolean) {
    const ticket = await this.find(id);
    const { affected } = await this.tickets.update(
      { id, status: SupportStatus.OPEN },
      { isPriority },
    );
    if (!affected) throw new ConflictException(CLOSED);
    this.announce(ticket, 'priority');
    return this.ticket(id);
  }

  /** Cierra el ticket y borra sus archivos del disco (regla 7). El texto queda. */
  async close(user: AuthenticatedUser, id: string) {
    const stored = await this.tickets.manager.transaction(async (m) => {
      await openTicket(m, id);
      const where = { ticketId: id, storedAs: Not(IsNull()) };
      const withFile = await m.find(SupportMessage, { where });
      const now = new Date();
      await m.update(SupportMessage, where, {
        storedAs: null,
        fileDeletedAt: now,
      });
      await m.update(
        SupportTicket,
        { id },
        {
          status: SupportStatus.CLOSED,
          closedAt: now,
          closedBy: user.id,
          unreadBySupport: 0,
        },
      );
      return namesOf(withFile);
    });
    await this.files.remove(stored);
    this.announce(await this.find(id), 'closed');
    return this.ticket(id);
  }

  ownerFile(messageId: string) {
    return this.file(messageId, {});
  }

  /** Regla 8: lo del disco que ya no es de ningún mensaje. */
  sweepFiles(): Promise<number> {
    return this.files.removeOrphans(
      async (names) =>
        new Set(namesOf(await this.messages.findBy({ storedAs: In(names) }))),
    );
  }

  // --- Lo común ---

  /** Fuera de horario el soporte está cerrado, salvo que el dueño quiera recibir (SPEC-58). */
  private async assertReceiving() {
    const schedule = await this.hours.schedule();
    if (schedule.receiving) return schedule;
    throw new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      code: SUPPORT_OFF_HOURS,
      message: closedText(schedule),
    });
  }

  private async find(id: string, where: FindOptionsWhere<SupportTicket> = {}) {
    const ticket = await this.tickets.findOne({
      where: { ...where, id },
      relations: { business: { organization: true } },
    });
    if (!ticket) throw new NotFoundException(NOT_FOUND);
    return ticket;
  }

  private async detail(ticket: SupportTicket, viewer: SupportViewer) {
    const schedule = await this.hours.schedule();
    const other = viewer === 'support' ? personKey(ticket) : SUPPORT_PERSON;
    const messages = await this.messages.find({
      where: { ticketId: ticket.id },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    return {
      schedule,
      limits: SUPPORT_LIMITS,
      /** Con quién se habla, y si tiene Turnetix abierto ahora. */
      other: { person: other, online: this.realtime.isOnline(other) },
      ticket: {
        ...ticketView(ticket, schedule.attending, viewer),
        messages: messages.map((m) => messageView(m, viewer)),
      },
    };
  }

  /** Valida antes de tocar la base; el archivo queda copiado en el disco. */
  private async prepare({
    text,
    file,
  }: SupportDraft): Promise<StoredSupportFile | null> {
    if (!text && !file)
      throw new BadRequestException('Escribe un mensaje o elige un archivo.');
    return file ? this.files.keep(file) : null;
  }

  /** Si el mensaje no se pudo guardar, su archivo tampoco se queda. */
  private async keepingFile<T>(
    stored: StoredSupportFile | null,
    save: () => Promise<T>,
  ): Promise<T> {
    try {
      return await save();
    } catch (error) {
      if (stored) await this.files.remove([stored.storedAs]);
      throw error;
    }
  }

  private async append(
    ticketId: string,
    author: Author,
    draft: SupportDraft,
    greeting: string | null = null,
  ) {
    const stored = await this.prepare(draft);
    await this.keepingFile(stored, () =>
      this.tickets.manager.transaction(async (m) => {
        const ticket = await openTicket(m, ticketId);
        if (stored) await assertRoomForFile(m, ticketId);
        await write(m, ticket, author, draft.text, stored);
        if (greeting) await greet(m, ticket, greeting);
      }),
    );
  }

  private async file(
    messageId: string,
    ticket: FindOptionsWhere<SupportTicket>,
  ) {
    const message = await this.messages.findOne({
      where: { id: messageId, ticket },
      relations: { ticket: true },
    });
    if (!message?.storedAs || !message.fileName)
      throw new NotFoundException(FILE_NOT_FOUND);
    return {
      storedAs: message.storedAs,
      name: message.fileName,
      type: message.fileType ?? 'application/octet-stream',
      kind: message.fileKind ?? ('document' as const),
    };
  }

  private showTyping(channel: string, ticket: SupportTicket) {
    if (ticket.status === SupportStatus.CLOSED) return;
    this.realtime.signal(channel, {
      type: 'support.typing',
      ticketId: ticket.id,
      person: personKey(ticket),
    });
  }

  /** A las pantallas abiertas del dueño y de esa institución. */
  private announce(ticket: SupportTicket, change: SupportChange) {
    const event = {
      type: 'support.changed',
      ticketId: ticket.id,
      change,
      userId: ticket.userId,
      professionalId: ticket.professionalId,
    } as const;
    this.realtime.publish(PLATFORM_CHANNEL, event);
    this.realtime.publish(ticket.businessId, event);
  }

  /** Al celular y al computador del dueño, sin hacer esperar a quien escribe. */
  private async notifyOwner(id: string, isNew: boolean) {
    try {
      const ticket = await this.find(id);
      const rings = await this.hours.ringsNow();
      await this.push.notifyOwners(ticketNotice(ticket, isNew, rings));
    } catch (error) {
      this.logger.error(
        `No se pudo avisar del ticket ${id}.`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

/** Dentro de su negocio y solo los suyos. */
function ownedBy(requester: SupportRequester) {
  const { businessId, userId, professionalId } = requester;
  return userId
    ? { businessId, userId }
    : { businessId, professionalId: professionalId as string };
}

/** Lo que puede leer: el administrador, lo de toda su institución. */
const visibleTo = (
  requester: SupportRequester,
): FindOptionsWhere<SupportTicket> =>
  requester.role === 'ADMIN'
    ? { businessId: requester.businessId }
    : ownedBy(requester);

const viewerOf = (
  requester: SupportRequester,
  ticket: SupportTicket,
): SupportViewer =>
  (
    requester.userId
      ? ticket.userId === requester.userId
      : ticket.professionalId === requester.professionalId
  )
    ? 'requester'
    : 'admin';

const pageOf = (query: { limit?: number; offset?: number }) => ({
  take: Math.min(query.limit ?? PAGE, MAX_PAGE),
  skip: query.offset ?? 0,
});

const namesOf = (messages: SupportMessage[]) =>
  messages.flatMap((m) => (m.storedAs ? [m.storedAs] : []));

/** El ticket bloqueado: nadie lo cierra mientras se escribe, ni al revés. */
async function openTicket(m: EntityManager, id: string) {
  const ticket = await m.findOne(SupportTicket, {
    where: { id },
    lock: { mode: 'pessimistic_write' },
  });
  if (!ticket) throw new NotFoundException(NOT_FOUND);
  if (ticket.status === SupportStatus.CLOSED)
    throw new ConflictException(CLOSED);
  return ticket;
}

async function assertRoomForFile(m: EntityManager, ticketId: string) {
  const files = await m.countBy(SupportMessage, {
    ticketId,
    storedAs: Not(IsNull()),
  });
  if (files >= SUPPORT_LIMITS.filesPerTicket)
    throw new ConflictException(
      `Este ticket ya tiene ${SUPPORT_LIMITS.filesPerTicket} archivos, que es el máximo. Describe lo que falta con un mensaje.`,
    );
}

/** El mensaje y lo que la lista muestra de él. */
async function write(
  m: EntityManager,
  ticket: SupportTicket,
  { fromSupport, name }: Author,
  text: string,
  file: StoredSupportFile | null,
) {
  const message = await m.save(
    m.create(SupportMessage, {
      ticketId: ticket.id,
      fromSupport,
      authorName: name.slice(0, 160),
      text,
      fileName: file?.name ?? null,
      fileKind: file?.kind ?? null,
      fileType: file?.mime ?? null,
      fileBytes: file?.bytes ?? null,
      storedAs: file?.storedAs ?? null,
    }),
  );
  await m.update(
    SupportTicket,
    { id: ticket.id },
    {
      ...(fromSupport
        ? { unreadByRequester: ticket.unreadByRequester + 1 }
        : { unreadBySupport: (ticket.unreadBySupport ?? 0) + 1 }),
      lastText: nextPreview(
        text,
        file?.kind ?? null,
        {
          text: ticket.lastText ?? '',
          fromSameSide: ticket.lastFromSupport === fromSupport,
          at: ticket.lastMessageAt ?? null,
        },
        message.createdAt,
      ),
      lastFromSupport: fromSupport,
      lastMessageAt: message.createdAt,
    },
  );
}

/**
 * El saludo automático (SPEC-59). Va después de lo que respondió y no cuenta
 * como una respuesta: ni en la lista, ni como mensaje sin leer.
 */
async function greet(m: EntityManager, ticket: SupportTicket, text: string) {
  const last = await m.findOneOrFail(SupportMessage, {
    where: { ticketId: ticket.id },
    order: { createdAt: 'DESC' },
  });
  await m.save(
    m.create(SupportMessage, {
      ticketId: ticket.id,
      fromSupport: true,
      isAutomatic: true,
      authorName: 'Turnetix',
      text,
      // En la misma transacción los dos tendrían la misma hora.
      createdAt: new Date(last.createdAt.getTime() + 1),
    }),
  );
}
