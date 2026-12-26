import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { PushService } from '../push/push.service';
import { Organization } from './entities/organization.entity';
import {
  BILLING_TIME_ZONE,
  billingToday,
  expiryNoticeFor,
  isTrial,
} from './helpers/billing';

const when = (daysLeft: number) =>
  daysLeft === 0 ? 'hoy' : daysLeft === 1 ? 'mañana' : `en ${daysLeft} días`;

/** Cada mañana, al celular del dueño: a quién se le está venciendo el plan (SPEC-56, regla 9). */
@Injectable()
export class ExpiryNoticesJob {
  private readonly logger = new Logger(ExpiryNoticesJob.name);

  constructor(
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
    private readonly push: PushService,
  ) {}

  @Cron('0 0 8 * * *', { timeZone: BILLING_TIME_ZONE })
  async run(today = billingToday()) {
    try {
      const clients = await this.organizations.find({
        where: {
          planId: Not(IsNull()),
          expiresOn: Not(IsNull()),
          suspendedAt: IsNull(),
        },
      });
      let sent = 0;
      for (const client of clients) {
        const notice = expiryNoticeFor(client, today);
        if (!notice) continue;
        // Antes de enviar: si algo falla, se prefiere un aviso menos a repetirlo.
        await this.organizations.update(client.id, {
          lastExpiryNotice: notice.key,
        });
        await this.push.notifyOwners({
          title: isTrial(client)
            ? 'Periodo gratuito por terminar'
            : 'Plan por vencer',
          body: `${client.name}: ${isTrial(client) ? 'termina' : 'vence'} ${when(notice.daysLeft)}.`,
          url: `/plataforma/clientes/${client.id}`,
          tag: `vence-${client.id}`,
        });
        sent += 1;
      }
      if (sent) this.logger.log(`Avisos de vencimiento: ${sent}.`);
      return sent;
    } catch (error) {
      this.logger.error(
        'No se pudieron revisar los vencimientos; se intenta mañana.',
        error instanceof Error ? error.stack : String(error),
      );
      return 0;
    }
  }
}
