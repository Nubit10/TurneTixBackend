/** Lo que ve cada lado de un ticket de soporte (SPEC-55). */
import type { SupportMessage } from '../entities/support-message.entity';
import type { SupportTicket } from '../entities/support-ticket.entity';
import type { SupportRole } from '../interfaces/support-requester';
import { SupportStatus } from '../interfaces/support-status';
import type { SupportTopic } from '../interfaces/support-topic';
import type { SupportFileKind } from './support-files';

export type SupportState = 'open' | 'paused' | 'closed';

/** Quién mira: el dueño, quien abrió el ticket, o el administrador de su institución. */
export type SupportViewer = 'support' | 'requester' | 'admin';

/** Sin prioridad, un ticket abierto descansa entre jornadas. */
export function stateOf(
  ticket: Pick<SupportTicket, 'status' | 'isPriority'>,
  attending: boolean,
): SupportState {
  if (ticket.status === SupportStatus.CLOSED) return 'closed';
  return attending || ticket.isPriority ? 'open' : 'paused';
}

export interface SupportMessageView {
  id: string;
  fromSupport: boolean;
  /** Respondió solo el sistema, no una persona. */
  automatic: boolean;
  authorName: string;
  text: string;
  /** `available: false`: el ticket se cerró y el archivo se borró. */
  file: {
    name: string;
    kind: SupportFileKind;
    type: string;
    bytes: number;
    available: boolean;
  } | null;
  createdAt: string;
}

export interface SupportTicketView {
  id: string;
  number: number;
  topic: SupportTopic;
  state: SupportState;
  isPriority: boolean;
  /** Lo abrió quien mira: solo ahí puede escribir. */
  mine: boolean;
  /** Sin leer por quien mira; el administrador no gasta los de otra persona. */
  unread: number;
  business: {
    id: string;
    /** La sede desde la que se escribe. */
    name: string;
    /** La institución de esa sede; con una sola, suele llamarse igual. */
    institution: string;
    city: string | null;
    department: string | null;
  };
  requester: { name: string; role: SupportRole };
  last: { text: string; fromSupport: boolean; at: string };
  createdAt: string;
  closedAt: string | null;
}

/** «Sede Principal» no dice de quién es el ticket: el nombre lo da la institución. */
export const institutionOf = ({ business }: SupportTicket): string =>
  business?.organization?.name ?? business?.name ?? '';

export function ticketView(
  ticket: SupportTicket,
  attending: boolean,
  viewer: SupportViewer,
): SupportTicketView {
  const unread = {
    support: ticket.unreadBySupport,
    requester: ticket.unreadByRequester,
    admin: 0,
  };
  return {
    id: ticket.id,
    number: ticket.number,
    topic: ticket.topic,
    state: stateOf(ticket, attending),
    isPriority: ticket.isPriority,
    mine: viewer === 'requester',
    unread: unread[viewer],
    business: {
      id: ticket.businessId,
      name: ticket.business?.name ?? '',
      institution: institutionOf(ticket),
      city: ticket.business?.city ?? null,
      department: ticket.business?.department ?? null,
    },
    requester: { name: ticket.requesterName, role: ticket.requesterRole },
    last: {
      text: ticket.lastText,
      fromSupport: ticket.lastFromSupport,
      at: ticket.lastMessageAt.toISOString(),
    },
    createdAt: ticket.createdAt.toISOString(),
    closedAt: ticket.closedAt?.toISOString() ?? null,
  };
}

export function messageView(
  message: SupportMessage,
  viewer: SupportViewer,
): SupportMessageView {
  return {
    id: message.id,
    fromSupport: message.fromSupport,
    automatic: message.isAutomatic,
    // El cliente habla con Turnetix, no con la cuenta de una persona.
    authorName:
      viewer !== 'support' && message.fromSupport
        ? 'Soporte Turnetix'
        : message.authorName,
    text: message.text,
    file: message.fileName
      ? {
          name: message.fileName,
          kind: message.fileKind ?? 'document',
          type: message.fileType ?? 'application/octet-stream',
          bytes: message.fileBytes ?? 0,
          available: message.storedAs !== null,
        }
      : null,
    createdAt: message.createdAt.toISOString(),
  };
}
