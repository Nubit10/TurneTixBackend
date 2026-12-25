import { SPEAKERS, speakerFor, speakersFrom } from './speakers';

describe('voces para elegir (SPEC-53)', () => {
  it('voz/voces.json trae dos mujeres y dos hombres', () => {
    const count = (g: string) => SPEAKERS.filter((s) => s.gender === g).length;
    expect([count('female'), count('male')]).toEqual([2, 2]);
  });

  it('acepta voces y mezclas; deja fuera las mal escritas y las repetidas', () => {
    const one = { id: 'ana', name: 'Ana', gender: 'female', style: 'F5' };
    expect(
      speakersFrom([
        one,
        { ...one, id: 'eva', style: 'F1*0.4+F5*0.6' },
        one,
        { ...one, id: 'mala', style: '../F1' },
        { ...one, id: 'sin-genero', gender: 'x' },
        null,
      ]).map((s) => s.id),
    ).toEqual(['ana', 'eva']);
    expect(speakersFrom({})).toEqual([]);
  });

  it('una voz que ya no existe pasa a la primera de su género', () => {
    expect(speakerFor({ speaker: 'borrada', gender: 'male' }).id).toBe('mateo');
  });
});
