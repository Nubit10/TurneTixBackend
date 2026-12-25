import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, IsNull, MoreThan, SelectQueryBuilder } from 'typeorm';
import { signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { isValidDate } from '../appointments/helpers/local-time';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { CLIENT_NOT_FOUND } from './client-reader.service';
import type { CreatePaymentDto, ListPaymentsDto } from './dto/payment.dto';
import { Organization } from './entities/organization.entity';
import { Payment } from './entities/payment.entity';
import {
  addMonths,
  billingToday,
  MONTHS_OF,
  timingOf,
} from './helpers/billing';
import { PaymentConcept, PaymentTiming } from './interfaces/billing';

const TIMING_SQL: Record<PaymentTiming, string> = {
  [PaymentTiming.ADVANCE]: 'p.paidOn < p.coversFrom',
  [PaymentTiming.ON_TIME]: 'p.paidOn = p.coversFrom',
  [PaymentTiming.LATE]: 'p.paidOn > p.coversFrom',
};

/** Los pagos de los clientes (SPEC-56, reglas 5 y 6). */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async ofClient(organizationId: string) {
    const payments = await this.dataSource.manager.find(Payment, {
      where: { organizationId },
      relations: { recordedBy: true },
      order: { paidOn: 'DESC', createdAt: 'DESC' },
    });
    return payments.map((p) => publicPayment(p));
  }

  async findAll({ limit = 50, offset = 0, ...filters }: ListPaymentsDto) {
    for (const date of [filters.from, filters.to])
      if (date && !isValidDate(date))
        throw new BadRequestException(`La fecha ${date} no existe.`);
    const query = this.filtered(filters);
    const [rows, total] = await query
      .leftJoinAndSelect('p.organization', 'o')
      .leftJoinAndSelect('p.recordedBy', 'u')
      .orderBy('p.paidOn', 'DESC')
      .addOrderBy('p.createdAt', 'DESC')
      .take(Math.min(limit, 200))
      .skip(offset)
      .getManyAndCount();
    // Los anulados se ven en la lista, pero no suman.
    const sums = await this.filtered(filters)
      .andWhere('p.voidedAt IS NULL')
      .select('COALESCE(SUM(p.amount), 0)::bigint', 'amount')
      .addSelect('COUNT(*)::int', 'payments')
      .addSelect(
        `COUNT(*) FILTER (WHERE ${TIMING_SQL.ADVANCE})::int`,
        'advance',
      )
      .addSelect(`COUNT(*) FILTER (WHERE ${TIMING_SQL.ON_TIME})::int`, 'onTime')
      .addSelect(`COUNT(*) FILTER (WHERE ${TIMING_SQL.LATE})::int`, 'late')
      .getRawOne<Record<string, string | number>>();
    return {
      total,
      summary: {
        amount: Number(sums?.amount ?? 0),
        payments: Number(sums?.payments ?? 0),
        advance: Number(sums?.advance ?? 0),
        onTime: Number(sums?.onTime ?? 0),
        late: Number(sums?.late ?? 0),
      },
      payments: rows.map((p) => ({
        ...publicPayment(p),
        client: { id: p.organizationId, name: p.organization?.name ?? '' },
      })),
    };
  }

  async create(
    user: AuthenticatedUser,
    organizationId: string,
    dto: CreatePaymentDto,
    ip: string | null,
  ) {
    if (!isValidDate(dto.paidOn))
      throw new BadRequestException(`La fecha ${dto.paidOn} no existe.`);
    if (dto.paidOn > billingToday())
      throw new BadRequestException('La fecha del pago no puede ser futura.');
    const concept = dto.concept ?? PaymentConcept.SUBSCRIPTION;
    const saved = await this.dataSource.transaction(async (m) => {
      const client = await m.findOne(Organization, {
        where: { id: organizationId },
        lock: { mode: 'for_no_key_update' },
      });
      if (!client) throw new NotFoundException(CLIENT_NOT_FOUND);
      let months = 0;
      let coversFrom: string | null = null;
      let coversTo: string | null = null;
      if (concept === PaymentConcept.SUBSCRIPTION) {
        if (!client.planId || !client.expiresOn)
          throw new BadRequestException(
            'Asígnale un plan al cliente antes de registrar una mensualidad.',
          );
        months = dto.months ?? MONTHS_OF[client.period];
        // Desde el vencimiento, no desde hoy: pagar antes no hace perder días.
        coversFrom = client.expiresOn;
        const anchor = client.startsOn
          ? Number(client.startsOn.slice(8))
          : undefined;
        coversTo = addMonths(coversFrom, months, anchor);
        await m.update(Organization, client.id, { expiresOn: coversTo });
      }
      const payment = await m.save(
        m.create(Payment, {
          organizationId,
          concept,
          amount: dto.amount,
          months,
          paidOn: dto.paidOn,
          coversFrom,
          coversTo,
          method: dto.method?.trim() || null,
          reference: dto.reference?.trim() || null,
          note: dto.note?.trim() || null,
          recordedById: user.id,
        }),
      );
      return { payment, client: client.name, expiresOn: coversTo };
    });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.PAGO_REGISTRADO,
      success: true,
      identifier: saved.client,
      detail: {
        clienteId: organizationId,
        pagoId: saved.payment.id,
        valor: dto.amount,
        concepto: concept,
        hasta: saved.expiresOn,
      },
    });
    return {
      payment: publicPayment(saved.payment),
      expiresOn: saved.expiresOn,
    };
  }

  /** No se borra: queda anulado, y si era el último, el vencimiento vuelve atrás. */
  async void(
    user: AuthenticatedUser,
    id: string,
    reason: string,
    ip: string | null,
  ) {
    const done = await this.dataSource.transaction(async (m) => {
      const payment = await m.findOne(Payment, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!payment) throw new NotFoundException('El pago indicado no existe.');
      if (payment.voidedAt)
        throw new BadRequestException('Ese pago ya estaba anulado.');
      const client = await m.findOneOrFail(Organization, {
        where: { id: payment.organizationId },
        lock: { mode: 'for_no_key_update' },
      });
      if (payment.concept === PaymentConcept.SUBSCRIPTION) {
        const later = await m.existsBy(Payment, {
          organizationId: client.id,
          concept: PaymentConcept.SUBSCRIPTION,
          voidedAt: IsNull(),
          coversFrom: MoreThan(payment.coversFrom!),
        });
        if (later)
          throw new BadRequestException(
            'Hay una mensualidad más reciente. Anula primero la última.',
          );
        // Si la fecha se cambió a mano después, se respeta.
        if (client.expiresOn === payment.coversTo)
          await m.update(Organization, client.id, {
            expiresOn: payment.coversFrom,
          });
      }
      await m.update(Payment, id, {
        voidedAt: new Date(),
        voidReason: reason.trim(),
      });
      return { client, payment };
    });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.PAGO_ANULADO,
      success: true,
      identifier: done.client.name,
      detail: {
        clienteId: done.client.id,
        pagoId: id,
        valor: done.payment.amount,
        motivo: reason.trim(),
      },
    });
    const { expiresOn } = await this.dataSource.manager.findOneByOrFail(
      Organization,
      { id: done.client.id },
    );
    return { expiresOn };
  }

  private filtered(
    filters: Pick<ListPaymentsDto, 'clientId' | 'from' | 'to' | 'timing'>,
  ): SelectQueryBuilder<Payment> {
    const q = this.dataSource.manager
      .createQueryBuilder(Payment, 'p')
      .where('TRUE');
    if (filters.clientId) q.andWhere('p.organizationId = :clientId', filters);
    if (filters.from) q.andWhere('p.paidOn >= :from', filters);
    if (filters.to) q.andWhere('p.paidOn <= :to', filters);
    if (filters.timing) q.andWhere(TIMING_SQL[filters.timing]);
    return q;
  }
}

const publicPayment = (p: Payment) => ({
  id: p.id,
  concept: p.concept,
  amount: p.amount,
  months: p.months,
  paidOn: p.paidOn,
  coversFrom: p.coversFrom,
  coversTo: p.coversTo,
  /** Anticipado, a tiempo o atrasado, y por cuántos días. */
  ...timingOf(p.paidOn, p.coversFrom),
  method: p.method,
  reference: p.reference,
  note: p.note,
  recordedBy: p.recordedBy?.fullName ?? null,
  voidedAt: p.voidedAt,
  voidReason: p.voidReason,
  createdAt: p.createdAt,
});
