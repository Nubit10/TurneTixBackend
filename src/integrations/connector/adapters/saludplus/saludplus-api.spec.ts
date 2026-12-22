import { cleanConfig, missingSecret } from '../../helpers/connector-config';
import { ConnectorFailure } from '../../helpers/connector-http';
import {
  patientOf,
  professionalByName,
  readEnvelope,
  statusOf,
  toAppointment,
  wallClockOfCita,
} from './saludplus-api';

const TZ = 'America/Bogota';
const UUID = '0b3d0090-de8e-4de2-9841-40565e88eeb2';

describe('Salud Plus (SPEC-40): su API', () => {
  it('estados: Admisionada sigue programada (D3), Incumplida no se toca', () => {
    expect(statusOf('Asignada')).toBe('SCHEDULED');
    expect(statusOf('ADMISIONADA')).toBe('SCHEDULED');
    expect(statusOf('Cancelada')).toBe('CANCELLED');
    expect(statusOf('Incumplida')).toBe('IGNORE');
    expect(statusOf(null)).toBe('IGNORE');
  });

  it('fecha y hora: sin zona es la del negocio; con zona se convierte', () => {
    expect(wallClockOfCita('2026-12-18T07:20:00', TZ)).toEqual({
      date: '2026-12-18',
      time: '07:20',
    });
    expect(wallClockOfCita('2026-12-18 14:05', TZ)).toEqual({
      date: '2026-12-18',
      time: '14:05',
    });
    // 12:20 UTC = 07:20 en Bogotá.
    expect(wallClockOfCita('2026-12-18T12:20:00Z', TZ)).toEqual({
      date: '2026-12-18',
      time: '07:20',
    });
    expect(wallClockOfCita('2026-12-18T02:00:00-05:00', TZ)).toEqual({
      date: '2026-12-18',
      time: '02:00',
    });
    expect(wallClockOfCita('18/12/2026', TZ)).toBeNull();
    expect(wallClockOfCita(undefined, TZ)).toBeNull();
  });

  it('su sobre: bien → el sobre; con error → su mensaje', () => {
    expect(
      readEnvelope({ isSuccessful: true, result: [1] }, 'leer').result,
    ).toEqual([1]);
    expect(() =>
      readEnvelope(
        { isSuccessful: false, isError: true, errorMessage: 'Rango inválido' },
        'leer las citas',
      ),
    ).toThrow('Salud Plus no pudo leer las citas: Rango inválido');
    expect(() => readEnvelope('hola', 'leer')).toThrow(ConnectorFailure);
  });

  it('el paciente del detalle: documento y nombre, o nada', () => {
    expect(
      patientOf({
        documentoPaciente: 1067890123,
        nombrePaciente: ' ANA  PEREZ ',
      }),
    ).toEqual({ document: '1067890123', name: 'ANA PEREZ' });
    expect(patientOf({ documentoPaciente: '123' })).toBeNull();
    expect(patientOf(null)).toBeNull();
  });

  it('D2: enlaza solo con UN médico activo del mismo nombre', () => {
    const pros = [
      { id: 'a', name: 'Álvaro Macea Zabala', isActive: true },
      { id: 'b', name: 'ANA PEREZ', isActive: true },
      { id: 'c', name: 'Ana Pérez', isActive: true },
      { id: 'd', name: 'LUIS GOMEZ', isActive: false },
    ];
    expect(professionalByName('ALVARO MACEA ZABALA', pros)).toBe('a');
    expect(professionalByName('Ana Perez', pros)).toBeNull(); // dos iguales
    expect(professionalByName('Luis Gómez', pros)).toBeNull(); // apagado
    expect(professionalByName('', pros)).toBeNull();
  });

  it('la cita en la forma de DigiTurno', () => {
    const item = toAppointment(
      {
        idCita: 77,
        fechaHoraInicio: '2026-12-18T07:20:00',
        estado: 'Asignada',
        idUsuario: 5,
        profesional: 'X',
        consulta: 'Consulta medicina general',
        idProcedimiento: '890201',
      },
      { date: '2026-12-18', time: '07:20' },
      { document: '123456', name: 'Ana Pérez' },
      UUID,
      'SCHEDULED',
    );
    expect(item).toEqual({
      externalId: 'sp-77',
      patient: { document: '123456', name: 'Ana Pérez' },
      professionalId: UUID,
      date: '2026-12-18',
      time: '07:20',
      procedure: 'Consulta medicina general',
      cups: '890201',
    });
  });
});

describe('Salud Plus (SPEC-40): configuración', () => {
  const base = () => ({
    adapter: 'saludplus',
    integrationId: UUID,
    saludplus: {
      environment: 'pruebas',
      clientId: 'digiturno',
      idInstitucion: 1,
    },
    secrets: { clientSecret: 's3cr3t' },
  });

  it('pide solo ambiente, clientId, institución y el secreto', () => {
    const { config, secrets } = cleanConfig(base());
    expect(config.adapter).toBe('saludplus');
    expect(config.saludplus).toEqual({
      environment: 'pruebas',
      clientId: 'digiturno',
      idInstitucion: 1,
    });
    expect(config.auth).toBeNull();
    expect(config.request).toBeNull();
    expect(secrets).toEqual({ clientSecret: 's3cr3t' });
    expect(missingSecret(config, {})).toBe('secrets.clientSecret');
    expect(missingSecret(config, { clientSecret: 'x' })).toBeNull();
  });

  it('rechaza lo que no es suyo', () => {
    const withUrl = { ...base(), request: { url: 'https://x' } };
    expect(() => cleanConfig(withUrl)).toThrow('"request" no es un campo');
    const badEnv = base();
    badEnv.saludplus.environment = 'otro';
    expect(() => cleanConfig(badEnv)).toThrow('saludplus.environment');
    const otherSecret = { ...base(), secrets: { password: 'x' } };
    expect(() => cleanConfig(otherSecret)).toThrow(
      'Salud Plus solo necesita "secrets.clientSecret".',
    );
    expect(() => cleanConfig({ ...base(), adapter: 'sap' })).toThrow(
      '"adapter" va como generic, saludplus.',
    );
  });

  it('sin adapter es el genérico de SPEC-34', () => {
    expect(() =>
      cleanConfig({ integrationId: UUID, saludplus: base().saludplus }),
    ).toThrow('"saludplus" no es un campo del conector.');
  });
});
