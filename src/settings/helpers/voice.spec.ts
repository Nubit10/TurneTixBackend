import {
  callText,
  callVoice,
  cleanVoice,
  defaultVoice,
  EXAMPLE_SLOT,
  nameForVoice,
  officeSaid,
  sanitizePhrase,
  storedVoice,
  type VoiceInput,
  voiceIdOf,
  voicePreviews,
  voiceProblem,
  type VoiceSettings,
} from './voice';

const slot = (over: Partial<VoiceInput> = {}): VoiceInput => ({
  seat: 'o1:p1',
  officeId: 'o1',
  officeName: 'CONS 03 - CONSULTA EXTERNA',
  officeNumber: 3,
  serviceId: 's1',
  serviceName: 'CONSULTA EXTERNA',
  professionalName: 'CARLOS RAMIREZ',
  ticketId: 't7',
  timesCalled: 1,
  calledAt: '2026-12-09T14:00:00.000Z',
  patientName: 'MARIA DEL CARMEN LOPEZ DIAZ',
  ...over,
});
const voice = (over: Partial<VoiceSettings> = {}): VoiceSettings => ({
  ...defaultVoice(),
  ...over,
});

describe('voz del llamado (SPEC-22)', () => {
  it('lee la de partida cuando no hay nada o está roto', () => {
    expect(storedVoice(null)).toEqual(defaultVoice());
    expect(storedVoice('x')).toEqual(defaultVoice());
    const read = storedVoice({
      enabled: false,
      pieces: ['office', 'office'],
      speed: 9,
      gender: 'male',
      officePhrase: '',
      officeSaidAs: { o1: '7', o2: 5 },
    });
    expect(read.enabled).toBe(false);
    expect(read.pieces).toEqual(['patient', 'office']);
    expect(read.speed).toBe(1);
    expect(read.gender).toBe('male');
    expect(read.officePhrase).toBe('consultorio número {number}');
    expect(read.officeSaidAs).toEqual({ o1: '7' });
  });

  it('SPEC-53: la voz elegida manda sobre el género; una desconocida se ignora', () => {
    expect(storedVoice({ speaker: 'mateo', gender: 'female' })).toMatchObject({
      speaker: 'mateo',
      gender: 'male',
    });
    expect(storedVoice({ speaker: 'otra', gender: 'male' })).toMatchObject({
      speaker: null,
      gender: 'male',
    });
    expect(
      cleanVoice(voice({ speaker: 'elena', gender: 'male' })),
    ).toMatchObject({ speaker: 'elena', gender: 'female' });
  });

  it('SPEC-53: una velocidad guardada con los límites de antes queda en el nuevo', () => {
    const speeds = [0.6, 0.85, 1.6].map(
      (speed) => storedVoice({ speed }).speed,
    );
    expect(speeds).toEqual([0.7, 0.85, 1.5]);
  });

  it('valida piezas, largos y que servicios y consultorios sean del negocio', () => {
    const ids = new Set(['s1']);
    const offices = new Set(['o1']);
    expect(voiceProblem(voice(), ids, offices)).toBeNull();
    expect(voiceProblem(voice({ pieces: [] }), ids, offices)).toMatch(
      /al menos/,
    );
    expect(
      voiceProblem(voice({ pieces: ['office', 'office'] }), ids, offices),
    ).toMatch(/una sola vez/);
    expect(
      voiceProblem(voice({ officePhrase: 'x'.repeat(81) }), ids, offices),
    ).toMatch(/80/);
    expect(
      voiceProblem(voice({ officePhraseByService: { s9: 'a' } }), ids, offices),
    ).toMatch(/no existe/);
    expect(
      voiceProblem(voice({ officeSaidAs: { o9: '1' } }), ids, offices),
    ).toMatch(/no existe/);
    expect(
      voiceProblem(
        voice({ officeSaidAs: { o1: 'x'.repeat(41) } }),
        ids,
        offices,
      ),
    ).toMatch(/40/);
  });

  it('sanea frases y descarta las vacías al guardar', () => {
    expect(sanitizePhrase(' a\n​b  c ')).toBe('a b c');
    const clean = cleanVoice(
      voice({
        officePhrase: '  ',
        officePhraseByService: { s1: ' ' },
        officeSaidAs: { o1: ' ruta\nmaterna ' },
      }),
    );
    expect(clean.officePhrase).toBe('consultorio número {number}');
    expect(clean.officePhraseByService).toEqual({});
    expect(clean.officeSaidAs).toEqual({ o1: 'ruta materna' });
  });

  it('nombre corto o completo, con partículas y tildes', () => {
    expect(nameForVoice('MARIA LOPEZ DIAZ', 'short')).toBe('María López');
    expect(nameForVoice('JOSE ANDRES PEREZ GOMEZ', 'short')).toBe('José Pérez');
    expect(nameForVoice('MARIA DEL CARMEN LOPEZ', 'full')).toBe(
      'María del Carmen López',
    );
    expect(nameForVoice('ANA RUIZ', 'short')).toBe('Ana Ruiz');
    // SPEC-49: con los nombres aparte no hay que contar palabras.
    expect(
      nameForVoice('LAZARO DE JESUS PEREZ GOMEZ', 'short', 'LAZARO DE JESUS'),
    ).toBe('Lázaro Pérez');
    expect(nameForVoice('ANA DE LA HOZ PEREZ', 'short', 'ANA')).toBe(
      'Ana de la Hoz',
    );
    expect(nameForVoice('ANA SAN MARTIN PEREZ', 'short', 'ANA')).toBe(
      'Ana San Martín',
    );
    expect(nameForVoice('ANA PEREZ GOMEZ', 'full', 'ANA')).toBe(
      'Ana Pérez Gómez',
    );
  });

  it('la frase de partida: nombre y consultorio', () => {
    expect(callText(voice(), slot({ patientName: 'MARIA LOPEZ DIAZ' }))).toBe(
      'María López, consultorio número 3.',
    );
  });

  it('el consultorio: sin número, con "dicho" de dígitos o de letras', () => {
    const v = voice({ officeSaidAs: { o2: '9', o3: 'ruta materna' } });
    expect(officeSaid(v, slot({ officeNumber: null }))).toBe(
      'Cons 03 - Consulta Externa',
    );
    expect(officeSaid(v, slot({ officeId: 'o2' }))).toBe(
      'consultorio número 9',
    );
    expect(officeSaid(v, slot({ officeId: 'o3' }))).toBe('ruta materna');
  });

  it('SPEC-43: con nombre en pantalla dice ese, sin frase ni número', () => {
    const named = slot({
      officeName: 'Obstetricia',
      officeNumber: null,
      namedOnScreen: true,
    });
    expect(officeSaid(voice(), named)).toBe('Obstetricia');
    // Aunque el servicio tenga su propia frase.
    const own = voice({
      officePhraseByService: { [named.serviceId]: 'puerta número {number}' },
    });
    expect(officeSaid(own, named)).toBe('Obstetricia');
    // Lo "dicho" para ese consultorio sigue mandando.
    const said = voice({ officeSaidAs: { [named.officeId]: 'ruta materna' } });
    expect(officeSaid(said, named)).toBe('ruta materna');
  });

  it('frase por servicio (D2), con y sin número', () => {
    const v = voice({
      officePhraseByService: { s2: 'consultorio número {number}, odontología' },
    });
    const odonto = slot({ serviceId: 's2', serviceName: 'ODONTOLOGIA' });
    expect(officeSaid(v, odonto)).toBe('consultorio número 3, odontología');
    expect(officeSaid(v, { ...odonto, officeNumber: null })).toBe(
      'consultorio odontología',
    );
    // El servicio no se repite si la frase ya lo nombra.
    expect(callText({ ...v, pieces: ['office', 'service'] }, odonto)).toBe(
      'Consultorio número 3, odontología.',
    );
    expect(callText({ ...v, pieces: ['office', 'service'] }, slot())).toBe(
      'Consultorio número 3, Consulta Externa.',
    );
  });

  it('lo que falta se cambia: sin nombre, "Siguiente paciente"; sin programa, el servicio', () => {
    const v = voice({ pieces: ['patient', 'program', 'professional'] });
    expect(callText(v, slot({ patientName: null, program: 'PYM' }))).toBe(
      'Siguiente paciente, Pym, con Carlos Ramírez.',
    );
    expect(callText(v, slot({ patientName: null }))).toBe(
      'Siguiente paciente, Consulta Externa, con Carlos Ramírez.',
    );
    expect(
      callText(
        voice({ pieces: ['specialty'] }),
        slot({ specialty: 'PEDIATRIA' }),
      ),
    ).toBe('Pediatria.');
  });

  it('la identidad cambia al repetir y no al releer', () => {
    const a = voiceIdOf(slot());
    expect(voiceIdOf(slot())).toBe(a);
    expect(voiceIdOf(slot({ timesCalled: 2 }))).not.toBe(a);
    expect(a).toMatch(/^l[0-9a-f]{16}$/);
  });

  it('apagada no viaja; encendida trae su configuración', () => {
    expect(callVoice(voice({ enabled: false }), slot())).toBeUndefined();
    const v = callVoice(voice({ bell: true, speed: 1.2 }), slot());
    expect(v).toMatchObject({ bell: true, speed: 1.2, gender: 'female' });
    expect(v?.id).toBe(voiceIdOf(slot()));
  });

  it('vista previa: ejemplo, por servicio y por consultorio', () => {
    const p = voicePreviews(
      voice(),
      [{ id: 's1', name: 'PEDIATRIA' }],
      [{ id: 'o1', name: 'CONS 05', number: 5, serviceId: 's1' }],
    );
    expect(p.example).toBe('María López, consultorio número 3.');
    expect(p.byService.s1).toBe('María López, consultorio número 3.');
    expect(p.byOffice.o1).toBe('consultorio número 5');
    expect(EXAMPLE_SLOT.calledAt).toBeNull();
  });
});
