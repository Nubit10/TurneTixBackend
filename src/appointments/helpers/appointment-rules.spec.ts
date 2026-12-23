import { Shift } from '../../professionals/interfaces/shift';
import { AppointmentStatus } from '../interfaces/appointment-status';
import {
  changeRequestProblem,
  reportProfessionalOf,
  whyNotCancel,
  whyNotChangeProfessional,
  whyNotReschedule,
} from './appointment-transitions';
import { whyNotAttending } from './attends';
import {
  blockForBooking,
  blocksWithPatients,
  bookableBlocks,
  outsideShiftMessage,
  shiftFromTimes,
  worksInBlock,
} from './booking-shift';
import {
  instantOf,
  isValidDate,
  time12,
  todayIn,
  wallClockOf,
} from './local-time';
import { normalizeDocument } from './patient-document';

const hours = {
  morningStart: '07:00',
  morningEnd: '12:00',
  afternoonStart: '13:00',
  afternoonEnd: '17:00',
};

describe('Documento del paciente (documento.ts)', () => {
  it('quita separadores y el tipo delante como palabra aparte', () => {
    expect(normalizeDocument('1.067.890.123')).toBe('1067890123');
    expect(normalizeDocument('CC 1.067.890.123')).toBe('1067890123');
    expect(normalizeDocument('c.c. 1067890123')).toBe('1067890123');
    expect(normalizeDocument('TI-1067')).toBe('1067');
  });

  it('no toca las letras del número ni un tipo pegado', () => {
    expect(normalizeDocument('AB123456')).toBe('AB123456');
    expect(normalizeDocument('CC1067890123')).toBe('CC1067890123');
    expect(normalizeDocument(' . - ')).toBe('');
  });
});

describe('Hora local del negocio', () => {
  it('fechas que existen', () => {
    expect(isValidDate('2026-12-08')).toBe(true);
    expect(isValidDate('2026-02-30')).toBe(false);
    expect(isValidDate('8/12/2026')).toBe(false);
  });

  it('una cita de la noche en Bogotá no se corre de día aunque en UTC ya sea mañana', () => {
    const instant = instantOf('2026-12-08', '21:30', 'America/Bogota');
    expect(instant.toISOString()).toBe('2026-12-09T02:30:00.000Z');
    expect(wallClockOf(instant, 'America/Bogota')).toEqual({
      date: '2026-12-08',
      time: '21:30',
    });
  });

  it('respeta el cambio de horario de otras zonas', () => {
    const summer = instantOf('2026-07-01', '09:00', 'Europe/Madrid');
    expect(summer.toISOString()).toBe('2026-07-01T07:00:00.000Z');
    const winter = instantOf('2026-12-01', '09:00', 'Europe/Madrid');
    expect(winter.toISOString()).toBe('2026-12-01T08:00:00.000Z');
  });

  it('hoy depende de la zona del negocio', () => {
    const now = new Date('2026-12-09T03:00:00Z');
    expect(todayIn('America/Bogota', now)).toBe('2026-12-08');
    expect(todayIn('Europe/Madrid', now)).toBe('2026-12-09');
  });

  it('hora en 12', () => {
    expect(time12('07:00')).toBe('7:00 a. m.');
    expect(time12('12:00')).toBe('12:00 p. m.');
    expect(time12('00:15')).toBe('12:15 a. m.');
    expect(time12('17:05')).toBe('5:05 p. m.');
  });
});

describe('Jornada para agendar (tiempo.ts)', () => {
  it('al minuto dentro de la jornada, con el fin excluido', () => {
    expect(blockForBooking('08:07', hours)).toBe(Shift.MORNING);
    expect(blockForBooking('12:00', hours)).toBeNull();
    expect(blockForBooking('12:30', hours)).toBeNull();
    expect(blockForBooking('13:00', hours)).toBe(Shift.AFTERNOON);
    expect(blockForBooking('17:00', hours)).toBeNull();
  });

  it('el aviso fuera de jornada da los rangos', () => {
    expect(outsideShiftMessage('12:30', hours)).toBe(
      'Las 12:30 p. m. están fuera de la jornada. Se agenda de 7:00 a. m. a 12:00 p. m. y de 1:00 p. m. a 5:00 p. m.',
    );
  });

  it('se agenda en la jornada de su ficha y donde ya tiene pacientes (SPEC-48)', () => {
    const { MORNING, AFTERNOON, FULL_DAY } = Shift;
    // De día completo con citas solo en la tarde: también se le da la mañana.
    expect(bookableBlocks(FULL_DAY, ['14:00'], hours)).toEqual([
      MORNING,
      AFTERNOON,
    ]);
    // Sin ninguna cita todavía: la de su ficha, no "ninguna".
    expect(bookableBlocks(MORNING, [], hours)).toEqual([MORNING]);
    expect(bookableBlocks(MORNING, ['14:00'], hours)).toEqual([
      MORNING,
      AFTERNOON,
    ]);
    expect(bookableBlocks(AFTERNOON, [], hours)).toEqual([AFTERNOON]);
  });

  it('la jornada se deduce de las citas; el almuerzo no cuenta', () => {
    expect(shiftFromTimes(['08:00', '09:00'], hours)).toBe(Shift.MORNING);
    expect(shiftFromTimes(['08:00', '14:00'], hours)).toBe(Shift.FULL_DAY);
    expect(shiftFromTimes(['12:20', '15:00'], hours)).toBe(Shift.AFTERNOON);
    expect(shiftFromTimes([], hours)).toBeNull();
  });

  it('las citas del día suman jornadas; la del almuerzo cae del lado del médico', () => {
    expect([...blocksWithPatients(['14:00'], hours)]).toEqual([
      Shift.AFTERNOON,
    ]);
    expect([...blocksWithPatients(['12:20', '15:00'], hours)]).toEqual([
      Shift.AFTERNOON,
    ]);
    expect(worksInBlock(Shift.FULL_DAY, Shift.AFTERNOON)).toBe(true);
    expect(worksInBlock(Shift.MORNING, Shift.AFTERNOON)).toBe(false);
  });
});

describe('Transiciones de la cita (cita-transiciones.ts)', () => {
  it('solo la programada se cancela o reprograma', () => {
    expect(whyNotCancel(AppointmentStatus.SCHEDULED)).toBeNull();
    expect(whyNotCancel(AppointmentStatus.CANCELLED)).toBe(
      'Esta cita ya estaba cancelada.',
    );
    expect(whyNotReschedule(AppointmentStatus.SCHEDULED)).toBeNull();
    expect(whyNotReschedule(AppointmentStatus.ATTENDED)).toBe(
      'La cita ya fue atendida; no se puede reprogramar.',
    );
  });

  it('cambiar profesional: la que llegó solo si su turno sigue en espera', () => {
    expect(
      whyNotChangeProfessional(AppointmentStatus.SCHEDULED, null),
    ).toBeNull();
    expect(
      whyNotChangeProfessional(AppointmentStatus.ARRIVED, {
        waiting: true,
        calledBy: null,
      }),
    ).toBeNull();
    expect(
      whyNotChangeProfessional(AppointmentStatus.ARRIVED, {
        waiting: false,
        calledBy: 'Dra. Ríos',
      }),
    ).toBe('Ya fue llamado por Dra. Ríos; no se puede mover.');
    expect(whyNotChangeProfessional(AppointmentStatus.CANCELLED, null)).toBe(
      'La cita está cancelada; no se puede mover.',
    );
  });

  it('la petición: mismo médico o sin motivo', () => {
    expect(
      changeRequestProblem({ current: 'a', target: 'a', reason: 'xxx' }),
    ).toBe('La cita ya es de ese profesional.');
    expect(
      changeRequestProblem({ current: 'a', target: 'b', reason: ' no ' }),
    ).toBe('Escribe el motivo del cambio de profesional.');
    expect(
      changeRequestProblem({ current: 'a', target: 'b', reason: 'Error' }),
    ).toBeNull();
  });

  it('el médico del reporte se conserva tras moverla', () => {
    expect(
      reportProfessionalOf({ professionalId: 'b', reportProfessionalId: 'a' }),
    ).toBe('a');
    expect(
      reportProfessionalOf({ professionalId: 'b', reportProfessionalId: null }),
    ).toBe('b');
  });
});

describe('Cuándo atiende un médico (profesional-atiende.ts)', () => {
  const ok = { name: 'X', isActive: true };
  it('atiende con todo activo, o sin consultorio', () => {
    expect(
      whyNotAttending({ professional: ok, service: ok, office: null }),
    ).toBeNull();
  });

  it('cada causa con su mensaje y el cierre de quien lo lee', () => {
    expect(
      whyNotAttending({
        professional: { name: 'A', isActive: false },
        service: ok,
        office: null,
      }),
    ).toBe('El profesional está inactivo.');
    expect(
      whyNotAttending({
        professional: ok,
        service: { name: 'Odontología', isActive: false },
        office: null,
      }),
    ).toBe('El servicio Odontología está desactivado.');
    expect(
      whyNotAttending(
        {
          professional: ok,
          service: ok,
          office: { name: 'C3', isActive: false, service: null },
        },
        'admit',
      ),
    ).toBe(
      'El consultorio C3 está desactivado; esta cita no se puede admisionar.',
    );
    expect(
      whyNotAttending({
        professional: ok,
        service: ok,
        office: {
          name: 'C4',
          isActive: true,
          service: { name: 'S', isActive: false },
        },
      }),
    ).toBe('El consultorio C4 es de un servicio desactivado.');
  });
});
