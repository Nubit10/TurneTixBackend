import { TicketStatus } from '../../tickets/interfaces/ticket-status';
import {
  alternativeDeskName,
  impliedRoom,
  suggestedRoom,
} from './admission-rules';
import {
  CHOOSE_DOCTOR,
  DOCTOR_NOT_THERE,
  doctorHere,
  NO_DOCTOR_TODAY,
  pickDoctor,
  requireReferable,
} from './referral-rules';

describe('módulo sugerido (SPEC-41, reglas 7–9)', () => {
  const room = (
    id: string,
    waiting: number,
    desksInUse: number,
    desksActive = 3,
  ) => ({ id, waiting, desksInUse, desksActive });

  it('el de menor espera por ventanilla en uso, contando a la nueva', () => {
    // A: 5/1 = 5; B: 7/3 = 2,3.
    expect(suggestedRoom([room('A', 4, 1), room('B', 6, 3)])).toBe('B');
    expect(suggestedRoom([room('A', 0, 1), room('B', 6, 3)])).toBe('A');
  });

  it('empate: el de más ventanillas; luego, el orden de las salas', () => {
    expect(suggestedRoom([room('A', 0, 1), room('B', 1, 2)])).toBe('B');
    expect(suggestedRoom([room('A', 1, 2), room('B', 1, 2)])).toBe('A');
  });

  it('no manda a donde nadie atiende, salvo que no atienda nadie', () => {
    expect(suggestedRoom([room('A', 0, 0), room('B', 9, 1)])).toBe('B');
    expect(suggestedRoom([room('A', 0, 0, 1), room('B', 0, 0, 4)])).toBe('B');
  });

  it('la sala fija manda, si es un módulo; sin módulos, ninguno', () => {
    const rooms = [room('A', 9, 1), room('B', 0, 3)];
    expect(suggestedRoom(rooms, 'A')).toBe('A');
    expect(suggestedRoom(rooms, 'otra')).toBe('B');
    expect(suggestedRoom([])).toBeNull();
  });

  it('el nombre de fábrica cuando "Ventanilla N" ya es de otro', () => {
    expect(alternativeDeskName(3)).toBe('Ventanilla 3 Admisiones');
  });
});

describe('a qué médico (regla 11)', () => {
  const ana = { id: 'ana', here: true };
  const luis = { id: 'luis', here: false };
  const eva = { id: 'eva', here: true };

  it('ninguno, el único, el que está, o a elegir', () => {
    expect(pickDoctor([])).toEqual({ problem: NO_DOCTOR_TODAY });
    expect(pickDoctor([luis])).toEqual({ doctor: luis });
    expect(pickDoctor([luis, ana])).toEqual({ doctor: ana });
    expect(pickDoctor([ana, eva])).toEqual({ problem: CHOOSE_DOCTOR });
  });

  it('el pedido, si atiende ahí hoy', () => {
    expect(pickDoctor([ana, eva], 'eva')).toEqual({ doctor: eva });
    expect(pickDoctor([ana], 'otro')).toEqual({ problem: DOCTOR_NOT_THERE });
  });

  it('está: con sesión, o hasta una hora después de su última cita', () => {
    const at = (now: string, session = false) =>
      doctorHere({ session, lastAppointment: '11:00', now });
    expect(at('07:00')).toBe(true);
    expect(at('12:00')).toBe(true);
    expect(at('12:01')).toBe(false);
    expect(at('16:00', true)).toBe(true);
    expect(
      doctorHere({ session: false, lastAppointment: null, now: '09:00' }),
    ).toBe(false);
  });
});

describe('a quién se puede enviar (reglas 14 y 15)', () => {
  const today = '2026-12-21';
  const check = (status: TicketStatus, date = today) =>
    requireReferable({ status, date }, today);

  it('a la llamada o la atendida de hoy', () => {
    expect(() => check(TicketStatus.CALLED)).not.toThrow();
    expect(() => check(TicketStatus.ATTENDED)).not.toThrow();
  });

  it('no a la que espera, no vino, se anuló o es de otro día', () => {
    expect(() => check(TicketStatus.WAITING)).toThrow(/todavía espera/);
    expect(() => check(TicketStatus.ABSENT)).toThrow(/No se presentó/);
    expect(() => check(TicketStatus.CANCELLED)).toThrow(/se anuló/);
    expect(() => check(TicketStatus.CALLED, '2026-12-20')).toThrow(
      /día anterior/,
    );
  });
});

describe('La admisión cuando no se dijo cuál (SPEC-47)', () => {
  const rooms = [{ id: 'A' }, { id: 'B' }];

  it('con varias, hay que elegir', () => {
    expect(impliedRoom(rooms)).toBeNull();
    expect(impliedRoom(rooms, 'otra')).toBeNull();
    expect(impliedRoom([])).toBeNull();
  });

  it('la única posible o la sala fija de la cuenta', () => {
    expect(impliedRoom([{ id: 'A' }])).toBe('A');
    expect(impliedRoom(rooms, 'B')).toBe('B');
  });
});
