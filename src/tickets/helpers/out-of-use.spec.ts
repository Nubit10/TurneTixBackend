import {
  whyCannotMoveToUnused,
  whyDoctorCannotClose,
  whyNeedsDoctor,
  whyOfficeCannotClose,
  whyServiceCannotClose,
} from './out-of-use';

describe('dejar fuera de uso con gente en la sala (SPEC-46)', () => {
  it('sin pacientes, todo se puede', () => {
    expect(
      whyOfficeCannotClose('CONS 1', false, [{ name: 'Ana', waiting: 0 }]),
    ).toBeNull();
    expect(whyServiceCannotClose('Odontología', 0)).toBeNull();
    expect(whyDoctorCannotClose('Ana', 0)).toBeNull();
    expect(whyNeedsDoctor('Farmacia', 0)).toBeNull();
  });

  it('el consultorio: primero quien está siendo atendido', () => {
    const waiting = [{ name: 'Ana', waiting: 2 }];
    expect(whyOfficeCannotClose('CONS 1', true, waiting)).toContain(
      'están atendiendo a alguien',
    );
    expect(
      whyOfficeCannotClose('CONS 1', false, [
        ...waiting,
        { name: 'Luis', waiting: 0 },
        { name: 'Eva', waiting: 1 },
      ]),
    ).toContain('3 pacientes de Ana, Eva están en la sala');
  });

  it('en singular cuando es uno', () => {
    expect(whyServiceCannotClose('Odontología', 1)).toContain(
      '1 paciente tiene turno abierto',
    );
    expect(whyDoctorCannotClose('Ana', 1)).toContain('1 paciente sin cerrar');
  });

  it('mover a algo desactivado solo se impide con pacientes', () => {
    const move = { who: 'Ana', destination: 'CONS 2', inUse: false, open: 1 };
    expect(whyCannotMoveToUnused(move)).toContain('está desactivado');
    expect(whyCannotMoveToUnused({ ...move, open: 0 })).toBeNull();
    expect(whyCannotMoveToUnused({ ...move, inUse: true })).toBeNull();
  });
});
