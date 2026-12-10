/**
 * LAS TILDES DE LOS NOMBRES, solo para la voz (SPEC-22, regla 4; monolito:
 * `lib/turnos/tildes-de-nombres.ts`). Los reportes traen los nombres en
 * MAYÚSCULAS y sin tilde ("JOSE PEREZ") y la voz acentúa la sílaba
 * equivocada. Solo entran palabras sin ambigüedad: si la forma sin tilde
 * también es un nombre (Ruiz, Ortiz, Valeria) no se toca. Lo que se muestra y
 * lo guardado no pasan por aquí.
 */
// prettier-ignore
const NAMES = [
  'josé', 'maría', 'jesús', 'sofía', 'andrés', 'iván', 'ángel', 'ángeles', 'rocío', 'inés',
  'raúl', 'martín', 'simón', 'julián', 'mónica', 'verónica', 'ángela', 'angélica', 'lucía', 'bárbara',
  'débora', 'úrsula', 'estefanía', 'rosalía', 'noemí', 'nohemí', 'belén', 'concepción', 'asunción', 'jazmín',
  'sebastián', 'nicolás', 'tomás', 'óscar', 'héctor', 'víctor', 'césar', 'félix', 'néstor', 'darío',
  'álvaro', 'adrián', 'fabián', 'damián', 'germán', 'hernán', 'joaquín', 'agustín', 'benjamín', 'efraín',
  'rubén', 'ramón', 'matías', 'elías', 'tobías', 'isaías', 'jeremías', 'josué', 'teófilo', 'arístides',
  'eliécer', 'rené', 'fermín', 'lázaro', 'hipólito', 'moisés', 'león', 'río', 'ríos', 'efrén',
];

// prettier-ignore
const SURNAMES = [
  'garcía', 'gonzález', 'rodríguez', 'hernández', 'martínez', 'sánchez', 'ramírez', 'pérez', 'gómez', 'lópez',
  'díaz', 'gutiérrez', 'jiménez', 'álvarez', 'vásquez', 'velásquez', 'vázquez', 'velázquez', 'suárez', 'benítez',
  'fernández', 'márquez', 'domínguez', 'chávez', 'beltrán', 'durán', 'galván', 'guzmán', 'bermúdez', 'cárdenas',
  'muñoz', 'peña', 'ibáñez', 'núñez', 'castaño', 'ordóñez', 'patiño', 'bolaños', 'mejía', 'narváez',
  'rincón', 'calderón', 'garzón', 'peñaloza', 'avendaño', 'londoño', 'montaño', 'zúñiga', 'quiñones', 'valdés',
  'cortés', 'solís', 'marín', 'rendón', 'tobón', 'echeverría', 'echavarría', 'arévalo', 'ávila', 'báez',
  'páez', 'méndez', 'vélez', 'téllez', 'sepúlveda', 'gálvez', 'acuña', 'chacón', 'córdoba', 'córdova',
  'garcés', 'rentería', 'cuéllar', 'muñetón', 'pinzón', 'pájaro', 'tuirán', 'lambraño', 'agámez', 'yáñez',
  'berrío', 'barón', 'morón', 'rondón', 'obregón', 'girón', 'leguízamo', 'bohórquez', 'enríquez', 'henríquez',
  'peñaranda', 'castañeda', 'saldaña', 'carreño', 'briceño', 'ureña', 'mariño', 'cáceres', 'aragón', 'fandiño',
  'gaitán', 'quirós', 'sáez', 'ballén', 'galán', 'román', 'pabón', 'ramón', 'muñiz', 'sáenz',
];

const withoutAccents = (word: string) =>
  word.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');

const hasAccent = (word: string) =>
  withoutAccents(word) !== word.normalize('NFC');

const WITH_ACCENT: ReadonlyMap<string, string> = new Map(
  [...NAMES, ...SURNAMES]
    .filter(hasAccent)
    .map((correct) => [withoutAccents(correct), correct]),
);

/** La palabra (en minúscula) con su tilde si es un nombre conocido; si no, igual. */
export function withNameAccent(word: string): string {
  if (hasAccent(word)) return word;
  return WITH_ACCENT.get(word) ?? word;
}
