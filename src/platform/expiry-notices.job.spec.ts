import type { Repository } from 'typeorm';
import type { PushNotice, PushService } from '../push/push.service';
import type { Organization } from './entities/organization.entity';
import { ExpiryNoticesJob } from './expiry-notices.job';
import { BillingPeriod, ClientKind } from './interfaces/billing';

describe('los avisos de vencimiento (SPEC-56, regla 9)', () => {
  it('avisa una vez por fecha y no repite al volver a correr', async () => {
    const client = {
      id: 'c1',
      name: 'IPS de prueba',
      planId: 'p',
      kind: ClientKind.PRIVATE,
      period: BillingPeriod.ANNUAL,
      expiresOn: '2027-03-31',
      suspendedAt: null,
      lastExpiryNotice: null as string | null,
    };
    const sent: PushNotice[] = [];
    const job = new ExpiryNoticesJob(
      {
        find: () => Promise.resolve([client]),
        update: (_: string, change: object) =>
          Promise.resolve(Object.assign(client, change)),
      } as unknown as Repository<Organization>,
      {
        notifyOwners: (notice: PushNotice) => {
          sent.push(notice);
          return Promise.resolve();
        },
      } as unknown as PushService,
    );
    expect(await job.run('2027-02-01')).toBe(0);
    expect(await job.run('2027-03-16')).toBe(1);
    expect(await job.run('2027-03-16')).toBe(0);
    expect(await job.run('2027-03-31')).toBe(1);
    expect(sent.map((n) => n.body)).toEqual([
      'IPS de prueba: vence en 15 días.',
      'IPS de prueba: vence hoy.',
    ]);
    expect(sent[0].url).toBe('/plataforma/clientes/c1');
  });
});
