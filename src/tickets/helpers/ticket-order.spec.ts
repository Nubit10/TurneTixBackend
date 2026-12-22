import {
  callText,
  defaultVoice,
  storedVoice,
  type VoiceInput,
} from '../../settings/helpers/voice';
import {
  patientRef,
  patientRefStart,
  publicName,
  ticketIdentity,
} from './ticket-order';

describe('SPEC-39 · nombre del turno', () => {
  it('a quién se llama, sin código ni número', () => {
    expect(ticketIdentity({ patientName: ' Ana Pérez ' })).toEqual({
      personName: 'Ana Pérez',
    });
    expect(ticketIdentity({ patientName: null })).toEqual({ personName: null });
  });

  it('nombre público con el nombre aparte (admisión y ventanilla)', () => {
    expect(publicName('Ana Sofía Pérez Gómez', 'Ana Sofía')).toBe('Ana P.');
    expect(publicName('JUAN DE LA HOZ', 'JUAN')).toBe('Juan H.');
    expect(publicName('Ana', 'Ana')).toBe('Ana');
  });

  it('nombre público con el nombre completo de la cita', () => {
    expect(publicName('MARIA FERNANDA LOPEZ DIAZ')).toBe('Maria L.');
    expect(publicName('ANA PEREZ GOMEZ')).toBe('Ana P.');
    expect(publicName('ana perez')).toBe('Ana P.');
    expect(publicName('Pedro')).toBe('Pedro');
    expect(publicName('  ')).toBeNull();
    expect(publicName(null)).toBeNull();
  });

  it('SPEC-42: en los mensajes, el nombre; sin él, "este paciente"', () => {
    expect(patientRef({ patientName: 'Ana Pérez' })).toBe('Ana Pérez');
    expect(patientRef({ patientName: ' ' })).toBe('este paciente');
    expect(patientRefStart({ patientName: null })).toBe('Este paciente');
  });
});

describe('SPEC-42 · la voz dice nombre y lugar', () => {
  const slot: VoiceInput = {
    seat: 'o1',
    officeId: 'o1',
    officeName: 'VENTANILLA 1',
    officeNumber: 1,
    serviceId: 's1',
    serviceName: 'Caja',
    professionalName: null,
    ticketId: 't1',
    timesCalled: 1,
    calledAt: null,
    patientName: 'ANA PEREZ GOMEZ',
  };

  it('de fábrica: "Ana Pérez, …"', () => {
    expect(callText(defaultVoice(), slot)).toBe(
      'Ana Pérez, consultorio número 1.',
    );
  });

  it('una ventanilla sin frase propia se dice por su nombre', () => {
    expect(callText(defaultVoice(), { ...slot, placeByName: true })).toBe(
      'Ana Pérez, Ventanilla 1.',
    );
  });

  it('una configuración guardada con "code" o "number" pasa a decir el nombre', () => {
    const pieces = (raw: string[]) => storedVoice({ pieces: raw }).pieces;
    expect(pieces(['code', 'office'])).toEqual(['patient', 'office']);
    expect(pieces(['number', 'code'])).toEqual(['patient']);
    expect(pieces(['service', 'patient', 'number'])).toEqual([
      'service',
      'patient',
    ]);
    // Quien no los usaba queda como estaba, aunque no diga el nombre.
    expect(pieces(['office'])).toEqual(['office']);
  });

  it('un turno viejo sin nombre: "Siguiente paciente"', () => {
    expect(
      callText(defaultVoice(), {
        ...slot,
        patientName: null,
        placeByName: true,
      }),
    ).toBe('Siguiente paciente, Ventanilla 1.');
  });
});
