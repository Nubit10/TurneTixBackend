/**
 * LA VOZ DEL LLAMADO (SPEC-22; monolito: `lib/turnos/voz-del-llamado.ts`,
 * `ajustes-de-voz.ts`). Puro: valida y lee los ajustes, arma el TEXTO que se
 * dice y la identidad de cada llamado. No sabe de audio ni de la base.
 *
 * D2: en vez de las dos "alas" fijas del monolito (consulta externa y
 * odontología, reconocida por el nombre), una frase general y una opcional
 * por servicio.
 */
import type { CallVoice } from '../../realtime/interfaces/realtime-event';
import { ADMISSIONS_PHRASE } from '../../admissions/helpers/admission-rules';
import { withNameAccent } from './name-accents';
import { speakerOf } from './speakers';

export type { CallVoice };

export const VOICE_PIECES = [
  'patient',
  'office',
  'service',
  'professional',
  'program',
  'specialty',
] as const;
export type VoicePiece = (typeof VOICE_PIECES)[number];

export const NAME_FORMATS = ['short', 'full'] as const;
export type NameFormat = (typeof NAME_FORMATS)[number];

export const VOICE_GENDERS = ['female', 'male'] as const;
export type VoiceGender = (typeof VOICE_GENDERS)[number];

/** SPEC-53: fuera de esto las voces repiten o se comen palabras. */
export const MIN_SPEED = 0.7;
export const MAX_SPEED = 1.5;
export const MAX_PHRASE = 80;
export const MAX_SAID = 40;
export const MAX_SAID_OFFICES = 300;
export const DEFAULT_OFFICE_PHRASE = 'consultorio número {number}';

export interface VoiceSettings {
  enabled: boolean;
  pieces: VoicePiece[];
  nameFormat: NameFormat;
  speed: number;
  volume: number;
  bell: boolean;
  gender: VoiceGender;
  /** SPEC-53: la voz elegida; `null` = la primera de su género. */
  speaker: string | null;
  officePhrase: string;
  officePhraseByService: Record<string, string>;
  officeSaidAs: Record<string, string>;
}

const DEFAULT: VoiceSettings = {
  enabled: true,
  // SPEC-42: "Ana Pérez, ventanilla 1".
  pieces: ['patient', 'office'],
  nameFormat: 'short',
  speed: 1,
  volume: 1,
  bell: false,
  gender: 'female',
  speaker: null,
  officePhrase: DEFAULT_OFFICE_PHRASE,
  officePhraseByService: {},
  officeSaidAs: {},
};

export const defaultVoice = (): VoiceSettings => ({
  ...DEFAULT,
  pieces: [...DEFAULT.pieces],
  officePhraseByService: {},
  officeSaidAs: {},
});

/**
 * Sin saltos de línea ni caracteres invisibles, espacios simples: el texto va
 * a una voz sintética, que los leería como basura. Idempotente.
 */
export function sanitizePhrase(text: string): string {
  return text
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

const isPiece = (v: unknown): v is VoicePiece =>
  VOICE_PIECES.some((p) => p === v);

/**
 * SPEC-42: quien decía el código o el número del turno pasa a decir el nombre.
 */
function withoutCode(pieces: readonly unknown[]): readonly unknown[] {
  const rest = pieces.filter((p) => p !== 'code' && p !== 'number');
  return rest.length === pieces.length || rest.includes('patient')
    ? rest
    : ['patient', ...rest];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Regla 1: lo que el DTO no alcanza a ver. null = sirve. */
export function voiceProblem(
  voice: VoiceSettings,
  serviceIds: ReadonlySet<string>,
  officeIds: ReadonlySet<string>,
): string | null {
  if (voice.pieces.length === 0) return 'Elige al menos un dato para la voz.';
  if (!voice.pieces.every(isPiece))
    return 'Ese dato no se puede decir en la voz.';
  if (new Set(voice.pieces).size !== voice.pieces.length)
    return 'Cada dato puede ir una sola vez.';
  if (voice.officePhrase.length > MAX_PHRASE)
    return `La frase admite hasta ${MAX_PHRASE} caracteres.`;
  for (const [serviceId, phrase] of Object.entries(
    voice.officePhraseByService,
  )) {
    if (!serviceIds.has(serviceId))
      return 'Uno de los servicios de la voz no existe. Recarga la página.';
    if (typeof phrase !== 'string' || phrase.length > MAX_PHRASE)
      return `La frase admite hasta ${MAX_PHRASE} caracteres.`;
  }
  const said = Object.entries(voice.officeSaidAs);
  if (said.length > MAX_SAID_OFFICES)
    return 'Hay demasiados consultorios configurados.';
  for (const [officeId, text] of said) {
    if (!officeIds.has(officeId))
      return 'Uno de los consultorios de la voz no existe. Recarga la página.';
    if (typeof text !== 'string' || text.length > MAX_SAID)
      return `El consultorio se dice con hasta ${MAX_SAID} caracteres.`;
  }
  return null;
}

/** Saneada para guardar: frase general vacía = la de partida; vacías por servicio o consultorio, fuera. */
export function cleanVoice(voice: VoiceSettings): VoiceSettings {
  const speaker = speakerOf(voice.speaker);
  const cleanMap = (map: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(map)
        .map(([k, v]) => [k, sanitizePhrase(v)] as const)
        .filter(([, v]) => v !== ''),
    );
  return {
    enabled: voice.enabled,
    pieces: [...voice.pieces],
    nameFormat: voice.nameFormat,
    speed: voice.speed,
    volume: voice.volume,
    bell: voice.bell,
    // El género es el de la voz elegida: lo usa el televisor si no llega el audio.
    gender: speaker?.gender ?? voice.gender,
    speaker: speaker?.id ?? null,
    officePhrase: sanitizePhrase(voice.officePhrase) || DEFAULT_OFFICE_PHRASE,
    officePhraseByService: cleanMap(voice.officePhraseByService),
    officeSaidAs: cleanMap(voice.officeSaidAs),
  };
}

/**
 * Regla 2: lo guardado, validado al leerlo. Ausente o roto: la de partida;
 * un campo que no sirve vuelve al suyo de partida.
 */
export function storedVoice(raw: unknown): VoiceSettings {
  const voice = defaultVoice();
  if (!isRecord(raw)) return voice;
  if (typeof raw.enabled === 'boolean') voice.enabled = raw.enabled;
  const pieces = Array.isArray(raw.pieces) ? withoutCode(raw.pieces) : [];
  if (
    pieces.length > 0 &&
    pieces.every(isPiece) &&
    new Set(pieces).size === pieces.length
  )
    voice.pieces = [...pieces];
  if (NAME_FORMATS.some((f) => f === raw.nameFormat))
    voice.nameFormat = raw.nameFormat as NameFormat;
  const inRange = (v: unknown, min: number, max: number): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  // Antes iba de 0.6 a 1.6: lo guardado así queda en el límite más cercano.
  if (inRange(raw.speed, 0.6, 1.6))
    voice.speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, raw.speed));
  if (inRange(raw.volume, 0, 1)) voice.volume = raw.volume;
  if (typeof raw.bell === 'boolean') voice.bell = raw.bell;
  if (VOICE_GENDERS.some((g) => g === raw.gender))
    voice.gender = raw.gender as VoiceGender;
  const speaker = speakerOf(raw.speaker);
  if (speaker) {
    voice.speaker = speaker.id;
    voice.gender = speaker.gender;
  }
  if (typeof raw.officePhrase === 'string')
    voice.officePhrase =
      sanitizePhrase(raw.officePhrase).slice(0, MAX_PHRASE) ||
      DEFAULT_OFFICE_PHRASE;
  const textMap = (v: unknown, max: number) =>
    isRecord(v)
      ? Object.fromEntries(
          Object.entries(v).flatMap(([k, text]) => {
            const clean = typeof text === 'string' ? sanitizePhrase(text) : '';
            return clean && clean.length <= max ? [[k, clean]] : [];
          }),
        )
      : {};
  voice.officePhraseByService = textMap(raw.officePhraseByService, MAX_PHRASE);
  voice.officeSaidAs = textMap(raw.officeSaidAs, MAX_SAID);
  return voice;
}

/** Si la voz dice ese dato: solo entonces viaja (regla 7). */
export const voiceSays = (voice: VoiceSettings, piece: VoicePiece) =>
  voice.enabled && voice.pieces.includes(piece);

// --- El texto (regla 4) ---

/** Lo que el texto necesita de un llamado: la casilla y lo que no siempre viaja. */
export interface VoiceInput {
  seat: string;
  officeId: string;
  officeName: string;
  officeNumber: number | null;
  serviceId: string;
  /** El nombre del servicio, sin abreviar. */
  serviceName: string;
  professionalName: string | null;
  /** El turno llamado; no se dice: identifica el llamado (`voiceIdOf`). */
  ticketId: string | null;
  /**
   * SPEC-39 (D2/D4): un consultorio de ventanilla sin frase propia se dice
   * por su nombre ("ventanilla 1"), no con "consultorio número".
   */
  placeByName?: boolean;
  /** SPEC-43: `officeName` es su nombre en pantalla: se dice ese y nada más. */
  namedOnScreen?: boolean;
  /**
   * SPEC-63: una ventanilla con funciones no es "admisiones": con la frase de
   * fábrica se dice por su nombre; una escrita por el negocio se respeta.
   */
  hasFunctions?: boolean;
  timesCalled: number;
  calledAt: string | null;
  patientName?: string | null;
  /** Solo los nombres, si se saben: dicen dónde empieza el apellido (SPEC-49). */
  patientFirstName?: string | null;
  /** El vigente si es UNO solo. */
  program?: string | null;
  specialty?: string | null;
}

const PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y']);
/** No terminan un apellido: "de la Hoz", "San Martín". */
const goesOn = (word: string) =>
  PARTICLES.has(word.toLocaleLowerCase('es')) || /^san$/i.test(word);

function properWord(word: string, index: number): string {
  const lower = withNameAccent(word.toLocaleLowerCase('es'));
  if (index > 0 && PARTICLES.has(lower)) return lower;
  return lower.charAt(0).toLocaleUpperCase('es') + lower.slice(1);
}

/** Con mayúscula en cada palabra, partículas en minúscula. */
function proper(text: string): string {
  return text.split(/\s+/).filter(Boolean).map(properWord).join(' ');
}

/**
 * Primer nombre y primer apellido: con 3 palabras la 2.ª, con 4 o más la 3.ª.
 * Con los nombres aparte no hay que contar: el apellido es lo que sigue, con
 * sus partículas ("Ana de la Hoz").
 */
export function nameForVoice(
  name: string,
  format: NameFormat,
  firstName?: string | null,
): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = (firstName ?? '').trim().split(/\s+/).filter(Boolean);
  if (format === 'short' && first.length && words.length > first.length) {
    const surname = words.slice(first.length);
    const at = surname.findIndex((word) => !goesOn(word));
    return [words[0], ...surname.slice(0, at < 0 ? undefined : at + 1)]
      .map(properWord)
      .join(' ');
  }
  const chosen =
    format === 'short' && words.length > 2
      ? [words[0], words.length === 3 ? words[1] : words[2]]
      : words;
  return chosen.map(properWord).join(' ');
}

const NUMBER_MARK = /\{\s*(?:number|n[uú]mero)\s*\}/giu;
// Sin número se va también la palabra "número" de delante y la coma de detrás.
const NUMBER_WITH_WORD =
  /(?:\bn[uú]mero\s+)?\{\s*(?:number|n[uú]mero)\s*\}\s*,?/giu;

function withoutLeftovers(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/\s+([,;:.])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/^[\s,;:.]+|[\s,;:.]+$/g, '');
}

function withNumber(phrase: string, number: string | null): string {
  return withoutLeftovers(
    number === null
      ? phrase.replace(NUMBER_WITH_WORD, ' ')
      : phrase.replace(NUMBER_MARK, number),
  );
}

/** La frase del consultorio de ese servicio; la general si no tiene. */
function phraseOf(voice: VoiceSettings, serviceId: string) {
  const own = sanitizePhrase(voice.officePhraseByService[serviceId] ?? '');
  return {
    phrase: own || sanitizePhrase(voice.officePhrase) || DEFAULT_OFFICE_PHRASE,
    own: own !== '',
  };
}

/**
 * Cómo se dice el consultorio. "Dicho" con solo dígitos: ese número en la
 * frase; con letras: tal cual. Sin número: con la frase del servicio, esa
 * frase sin el número; con la general, el nombre del consultorio (decir solo
 * "consultorio" no guía a nadie). Lo que quede vacío: el nombre. Con nombre en
 * pantalla (SPEC-43): ese, sin la frase; lo "dicho" sigue mandando.
 */
export function officeSaid(
  voice: VoiceSettings,
  slot: Pick<
    VoiceInput,
    | 'officeId'
    | 'officeName'
    | 'officeNumber'
    | 'serviceId'
    | 'placeByName'
    | 'namedOnScreen'
    | 'hasFunctions'
  >,
): string {
  const { phrase, own } = phraseOf(voice, slot.serviceId);
  const place = proper(slot.officeName);
  const said = sanitizePhrase(voice.officeSaidAs[slot.officeId] ?? '');
  if (said)
    return /^\d+$/.test(said)
      ? withNumber(phrase, said) || place
      : withoutLeftovers(said) || place;
  const factoryPhrase = !own || phrase === ADMISSIONS_PHRASE;
  if (
    slot.namedOnScreen ||
    (slot.placeByName && !own) ||
    (slot.hasFunctions && factoryPhrase)
  )
    return place;
  if (slot.officeNumber === null)
    return own ? withNumber(phrase, null) || place : place;
  return withNumber(phrase, String(slot.officeNumber)) || place;
}

const wordsOf = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleUpperCase('es')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Palabras completas y seguidas: "PYM" no está dentro de "PYMES". */
function saysWords(text: string, wanted: string): boolean {
  const target = wordsOf(wanted).join(' ');
  return (
    target !== '' && ` ${wordsOf(text).join(' ')} `.includes(` ${target} `)
  );
}

/** Un turno viejo, sin nombre: no hay a quién nombrar (SPEC-42). */
export const NAMELESS = 'Siguiente paciente';

type Piece = (slot: VoiceInput, voice: VoiceSettings) => string | null;

const PIECES: Record<VoicePiece, Piece> = {
  patient: (s, v) =>
    s.patientName?.trim()
      ? nameForVoice(s.patientName, v.nameFormat, s.patientFirstName)
      : NAMELESS,
  office: (s, v) => officeSaid(v, s),
  service: (s, v) => {
    if (!s.serviceName.trim()) return null;
    if (
      v.pieces.includes('office') &&
      saysWords(officeSaid(v, s), s.serviceName)
    )
      return null;
    return proper(s.serviceName);
  },
  professional: (s) =>
    s.professionalName?.trim() ? `con ${proper(s.professionalName)}` : null,
  program: (s) => (s.program?.trim() ? proper(s.program) : null),
  specialty: (s) => (s.specialty?.trim() ? proper(s.specialty) : null),
};

/** Regla 5: lo que se dice en lugar de un dato que falta. */
function pieceToSay(piece: VoicePiece, slot: VoiceInput): VoicePiece {
  if (piece === 'program' && !slot.program?.trim()) return 'service';
  if (piece === 'specialty' && !slot.specialty?.trim()) return 'service';
  return piece;
}

export function callText(voice: VoiceSettings, slot: VoiceInput): string {
  const pieces = [...new Set(voice.pieces.map((p) => pieceToSay(p, slot)))]
    .map((p) => PIECES[p](slot, voice))
    .filter((p): p is string => !!p);
  const text = pieces.join(', ');
  return `${text.charAt(0).toLocaleUpperCase('es')}${text.slice(1)}.`;
}

// --- La identidad (regla 8) ---

/** FNV-1a de 32 bits. */
function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Puesto, turno, veces y hora: repetir da otro id; reconectar, el mismo. */
export function voiceIdOf(
  slot: Pick<VoiceInput, 'seat' | 'ticketId' | 'timesCalled' | 'calledAt'>,
): string {
  const base = [
    slot.seat,
    slot.ticketId ?? '',
    slot.timesCalled,
    slot.calledAt ?? '',
  ].join('|');
  return `l${fnv1a(base, 0x811c9dc5)}${fnv1a(base, 0x01234567)}`;
}

/**
 * SPEC-36 (regla 18): una ventanilla de admisión dice SIEMPRE el nombre y el
 * puesto (con la frase del servicio Admisiones), sean cuales sean las piezas.
 */
export function deskVoice(voice: VoiceSettings): VoiceSettings {
  return { ...voice, pieces: ['patient', 'office'] };
}

/** Lo que viaja en `ticket.called`; apagada, nada. */
export function callVoice(
  voice: VoiceSettings,
  slot: VoiceInput,
): CallVoice | undefined {
  if (!voice.enabled || !slot.ticketId) return undefined;
  return {
    id: voiceIdOf(slot),
    text: callText(voice, slot),
    volume: voice.volume,
    bell: voice.bell,
    gender: voice.gender,
    ...(voice.speaker ? { speaker: voice.speaker } : {}),
    speed: voice.speed,
  };
}

// --- Probar (reglas 10 y 11) ---

/** Datos inventados: nunca de un paciente. */
export const EXAMPLE_SLOT: Readonly<VoiceInput> = Object.freeze({
  seat: 'example',
  officeId: 'example',
  officeName: 'Consultorio 3',
  officeNumber: 3,
  serviceId: 'example',
  serviceName: 'Consulta externa',
  professionalName: 'CARLOS RAMIREZ',
  ticketId: 'example',
  timesCalled: 1,
  calledAt: null,
  patientName: 'MARIA FERNANDA LOPEZ DIAZ',
  program: 'PYM',
  specialty: 'MEDICINA INTERNA',
});

export interface VoicePreviews {
  example: string;
  byService: Record<string, string>;
  byOffice: Record<string, string>;
}

export function voicePreviews(
  voice: VoiceSettings,
  services: ReadonlyArray<{ id: string; name: string }>,
  offices: ReadonlyArray<{
    id: string;
    name: string;
    number: number | null;
    serviceId: string | null;
    namedOnScreen?: boolean;
    hasFunctions?: boolean;
  }>,
): VoicePreviews {
  return {
    example: callText(voice, EXAMPLE_SLOT),
    byService: Object.fromEntries(
      services.map((s) => [
        s.id,
        callText(voice, {
          ...EXAMPLE_SLOT,
          serviceId: s.id,
          serviceName: s.name,
        }),
      ]),
    ),
    byOffice: Object.fromEntries(
      offices.map((o) => [
        o.id,
        officeSaid(voice, {
          officeId: o.id,
          officeName: o.name,
          officeNumber: o.number,
          serviceId: o.serviceId ?? '',
          namedOnScreen: o.namedOnScreen,
          hasFunctions: o.hasFunctions,
        }),
      ]),
    ),
  };
}
