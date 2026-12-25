/**
 * El aviso que recibe el dueño en el celular (SPEC-55): quién, de dónde y de
 * qué trata. No lleva lo que escribieron: puede nombrar a un paciente.
 */
import type { PushNotice } from '../../push/push.service';
import type { SupportTicket } from '../entities/support-ticket.entity';
import { SUPPORT_ROLE_LABEL } from '../interfaces/support-requester';
import { SUPPORT_TOPIC_LABEL } from '../interfaces/support-topic';
import { institutionOf } from './support-view';

export function ticketNotice(
  ticket: SupportTicket,
  isNew: boolean,
  /** Hay jornada, o el dueño quiere que suenen a toda hora (SPEC-58, regla 7). */
  rings: boolean,
): PushNotice {
  const { business } = ticket;
  const institution = institutionOf(ticket);
  const site = business?.name === institution ? null : business?.name;
  const place = [institution, site, business?.city].filter(Boolean).join(', ');
  return {
    title: isNew
      ? `Ticket nuevo #${ticket.number}: ${SUPPORT_TOPIC_LABEL[ticket.topic]}`
      : `Respuesta en el ticket #${ticket.number}`,
    body: `${ticket.requesterName} (${SUPPORT_ROLE_LABEL[ticket.requesterRole]})\n${place}`,
    url: `/plataforma/soporte?ticket=${ticket.id}`,
    tag: `ticket-${ticket.id}`,
    silent: !rings && !ticket.isPriority,
  };
}
