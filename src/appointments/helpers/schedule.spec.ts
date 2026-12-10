import { Shift } from '../../professionals/interfaces/shift';
import { AppointmentStatus } from '../interfaces/appointment-status';
import {
  buildAgenda,
  doctorMatch,
  pageOf,
  patientMatch,
  ScheduleDoctor,
  ScheduleItem,
  searchText,
} from './schedule';

const hours = {
  morningStart: '07:00',
  morningEnd: '12:00',
  afternoonStart: '13:00',
  afternoonEnd: '17:00',
};

const doctor = (
  id: string,
  extra: Partial<ScheduleDoctor> = {},
): ScheduleDoctor => ({
  professionalId: id,
  name: id,
  shift: Shift.FULL_DAY,
  serviceId: 's1',
  service: 'Consulta',
  officeId: null,
  office: null,
  officeServiceId: null,
  officeService: null,
  officeNumber: null,
  temporary: false,
  ...extra,
});

const item = (
  professionalId: string,
  time: string,
  patientName = `P ${time}`,
  extra: Partial<ScheduleItem<string>> = {},
): ScheduleItem<string> => ({
  professionalId,
  time,
  patientName,
  patientDocument: '1000',
  status: AppointmentStatus.SCHEDULED,
  value: `${professionalId}|${time}|${patientName}`,
  ...extra,
});

const agenda = (
  doctors: ScheduleDoctor[],
  items: ScheduleItem<string>[],
  filter: {
    shift?: Shift.MORNING | Shift.AFTERNOON;
    q?: string;
    serviceId?: string;
  } = {},
) =>
  buildAgenda({
    hours,
    appointmentMinutes: 15,
    doctors,
    items,
    filter: { shift: Shift.MORNING, ...filter },
  });

describe('Agenda en tarjetas (SPEC-12)', () => {
  it('sin texto: solo los médicos con citas en la jornada, en orden de hora', () => {
    const a = agenda(
      [doctor('ana'), doctor('vacio')],
      [item('ana', '08:00'), item('ana', '07:09'), item('ana', '14:00')],
    );
    expect(a.cards.map((c) => c.professionalId)).toEqual(['ana']);
    expect(a.cards[0].items).toEqual([
      'ana|07:09|P 07:09',
      'ana|08:00|P 08:00',
    ]);
    expect(a.shifts.map((s) => s.appointments)).toEqual([2, 1]);
    expect(a.shifts[0].slots.at(-1)).toBe('11:45');
    expect(a.summary).toEqual({
      appointments: 2,
      attended: 0,
      professionals: 1,
    });
  });

  it('la cita del almuerzo cae del lado de la jornada del médico ese día', () => {
    const items = [item('t', '12:30'), item('t', '15:00')];
    const a = agenda([doctor('t')], items, { shift: Shift.AFTERNOON });
    expect(a.cards[0].items).toHaveLength(2);
  });

  it('texto del médico (sin tildes): tarjeta completa; sin citas sale si trabaja esa jornada', () => {
    const docs = [
      doctor('m', { name: 'María Gómez' }),
      doctor('t', { name: 'María Tarde', shift: Shift.AFTERNOON }),
      doctor('x', { name: 'Otro' }),
    ];
    const a = agenda(docs, [item('x', '08:00')], { q: 'MARIA' });
    expect(a.cards.map((c) => [c.professionalId, c.matchedBy])).toEqual([
      ['m', 'professional'],
    ]);
    expect(a.summary.professionals).toBe(0);
  });

  it('texto del consultorio: por nombre o por número ("cons 3", "consultorio 3")', () => {
    const docs = [
      doctor('c3', { office: 'CONS 03- CONSULTA EXTERNA', officeNumber: 3 }),
      doctor('c13', { office: 'CONS 13- CONSULTA EXTERNA', officeNumber: 13 }),
    ];
    const items = [item('c3', '08:00'), item('c13', '08:00')];
    for (const q of ['cons 03', 'cons 3', 'Consultorio 3'])
      expect(
        agenda(docs, items, { q }).cards.map((c) => c.professionalId),
      ).toEqual(['c3']);
    expect(agenda(docs, items, { q: 'cons 3' }).cards[0].matchedBy).toBe(
      'office',
    );
  });

  it('texto del paciente: solo sus citas y solo las tarjetas que las tienen', () => {
    const docs = [doctor('a'), doctor('b')];
    const items = [
      item('a', '07:00', 'JUAN PÉREZ', { patientDocument: '1234567' }),
      item('a', '08:00', 'ANA'),
      item('b', '09:00', 'LUIS'),
    ];
    const byName = agenda(docs, items, { q: 'juan perez' });
    expect(
      byName.cards.map((c) => [c.professionalId, c.matchedBy, c.items.length]),
    ).toEqual([['a', 'patient', 1]]);
    expect(byName.summary.appointments).toBe(1);
    expect(agenda(docs, items, { q: '4567' }).cards[0].items).toHaveLength(1);
    // Menos de 3 dígitos no busca en el documento.
    expect(agenda(docs, items, { q: '12' }).cards).toEqual([]);
  });

  it('servicio: el de la ficha o el del consultorio del día', () => {
    const docs = [
      doctor('ficha', { serviceId: 'odo' }),
      doctor('cons', { officeServiceId: 'odo' }),
      doctor('otro'),
    ];
    const items = ['ficha', 'cons', 'otro'].map((id) => item(id, '08:00'));
    expect(
      agenda(docs, items, { serviceId: 'odo' }).cards.map(
        (c) => c.professionalId,
      ),
    ).toEqual(['cons', 'ficha']);
  });

  it('atendidas cuentan aparte', () => {
    const a = agenda(
      [doctor('a')],
      [
        item('a', '07:00', 'X', { status: AppointmentStatus.ATTENDED }),
        item('a', '08:00'),
      ],
    );
    expect(a.cards[0].attended).toBe(1);
    expect(a.summary.attended).toBe(1);
  });

  it('páginas de 10 sin repetir ni saltar; más allá del final, vacía', () => {
    const list = Array.from({ length: 30 }, (_, i) => i);
    const pages = [0, 10, 20].map((o) => pageOf(list, o, 10));
    expect(pages.flatMap((p) => p.items)).toEqual(list);
    expect(pages.map((p) => p.hasMore)).toEqual([true, true, false]);
    expect(pageOf(list, 30, 10)).toEqual({ items: [], hasMore: false });
  });

  it('búsqueda normalizada y coincidencias sueltas', () => {
    expect(searchText('  Consultorio   ÑÚ ')).toBe('consultorio nu');
    expect(
      doctorMatch({ name: 'X', office: null, officeNumber: null }, 'cons 1'),
    ).toBeNull();
    expect(
      patientMatch({ patientName: 'ANA', patientDocument: '98765' }, 'cc 876'),
    ).toBe(true);
  });
});
