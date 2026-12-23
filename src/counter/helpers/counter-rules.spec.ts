import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { QueueMode } from '../../services/interfaces/queue-mode';
import {
  counterFits,
  isForeign,
  NOT_YOURS,
  occupiedMessage,
  requireCompatibleCounter,
  requireIssuable,
  requireOwnCounterTicket,
  waitingMinutes,
} from './counter-rules';

const caja = {
  id: 's1',
  name: 'Caja',
  queueMode: QueueMode.SHARED,
  isActive: true,
};
const consulta = {
  ...caja,
  id: 's2',
  name: 'Consulta',
  queueMode: QueueMode.BY_PROFESSIONAL,
};
const v1 = { name: 'Ventanilla 1', serviceId: 's1', isActive: true };

describe('Ventanilla (SPEC-28)', () => {
  it('entrega solo en servicios de ventanilla activos', () => {
    expect(() => requireIssuable(caja)).not.toThrow();
    expect(() => requireIssuable(consulta)).toThrow(
      'Este servicio atiende por cita: el turno se genera al registrar la llegada del paciente.',
    );
    expect(() => requireIssuable({ ...caja, isActive: false })).toThrow(
      'El servicio Caja está desactivado; no genera turnos.',
    );
  });

  it('la ventanilla tiene que ser del servicio o genérica', () => {
    expect(counterFits(caja, v1)).toBe(true);
    expect(counterFits(caja, { serviceId: null })).toBe(true);
    expect(counterFits(caja, { serviceId: 's9' })).toBe(false);
  });

  it('valida servicio de ventanilla, ventanilla compatible y en uso', () => {
    expect(() => requireCompatibleCounter(caja, v1)).not.toThrow();
    expect(() => requireCompatibleCounter(consulta, v1)).toThrow(
      'Consulta atiende por cita: a sus pacientes los llama su profesional desde su consultorio.',
    );
    expect(() =>
      requireCompatibleCounter(caja, { ...v1, serviceId: 's9' }),
    ).toThrow(
      'Ventanilla 1 no pertenece a Caja. Elige un punto de atención de ese servicio.',
    );
    expect(() =>
      requireCompatibleCounter(caja, { ...v1, isActive: false }),
    ).toThrow(BadRequestException);
    expect(() =>
      requireCompatibleCounter({ ...caja, isActive: false }, v1),
    ).toThrow('El servicio Caja está desactivado.');
  });

  it('ocupada: nombra a quien la usa o "otro funcionario"', () => {
    expect(occupiedMessage('Ventanilla 1', 'Ana', 'Luis Gil')).toBe(
      'Ventanilla 1 lo está usando Ana en este momento y atiende a Luis Gil.',
    );
    expect(occupiedMessage('Ventanilla 1', null, 'este paciente')).toContain(
      'otro funcionario',
    );
  });

  it('ajeno: de un médico o llamado por otra cuenta', () => {
    expect(isForeign({ professionalId: null, calledBy: 'u1' }, 'u1')).toBe(
      false,
    );
    expect(isForeign({ professionalId: null, calledBy: 'u2' }, 'u1')).toBe(
      true,
    );
    expect(isForeign({ professionalId: 'p1', calledBy: 'p1' }, 'u1')).toBe(
      true,
    );
  });

  it('repetir o cerrar solo el turno propio de ventanilla (403)', () => {
    const mine = { professionalId: null, calledBy: 'u1' };
    expect(() =>
      requireOwnCounterTicket(mine, QueueMode.SHARED, 'u1'),
    ).not.toThrow();
    expect(() => requireOwnCounterTicket(mine, QueueMode.SHARED, 'u2')).toThrow(
      ForbiddenException,
    );
    expect(() =>
      requireOwnCounterTicket(mine, QueueMode.BY_PROFESSIONAL, 'u1'),
    ).toThrow(NOT_YOURS);
  });

  it('minutos de espera, nunca negativos', () => {
    const t0 = new Date('2026-12-10T10:00:00Z');
    expect(waitingMinutes(t0, new Date('2026-12-10T10:07:59Z'))).toBe(7);
    expect(waitingMinutes(t0, new Date('2026-12-10T09:59:00Z'))).toBe(0);
  });
});
