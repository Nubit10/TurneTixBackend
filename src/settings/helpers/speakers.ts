/**
 * LAS VOCES QUE EL NEGOCIO PUEDE ELEGIR (SPEC-53). Están en `voz/voces.json`:
 * para agregar una se escribe allí y se reinicia la API, sin tocar código
 * (guía: docs/VOZ-VPS.md). El `id` es el que se guarda en los ajustes; `style`,
 * una voz del motor (`F3`) o una mezcla (`F1*0.5+F2*0.5`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface Speaker {
  id: string;
  name: string;
  gender: 'female' | 'male';
  description: string;
  style: string;
}

const FILE = resolve(__dirname, '..', '..', '..', 'voz', 'voces.json');
const STYLE = /^[FM][1-5](\*[\d.]+)?(\+[FM][1-5](\*[\d.]+)?)*$/;

/** Las que están bien escritas; una con errores no deja a la API sin las demás. */
export function speakersFrom(raw: unknown): Speaker[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return (raw as Array<Partial<Speaker> | null>).flatMap((v) => {
    const { id, name, gender, description, style } = v ?? {};
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,30}$/.test(id)) return [];
    if (seen.has(id) || typeof name !== 'string' || !name.trim()) return [];
    if (gender !== 'female' && gender !== 'male') return [];
    if (typeof style !== 'string' || !STYLE.test(style)) return [];
    seen.add(id);
    return [{ id, name, gender, description: description ?? '', style }];
  });
}

function load(): Speaker[] {
  if (!existsSync(FILE)) return [];
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8')) as unknown;
    const speakers = speakersFrom(raw);
    if (!Array.isArray(raw) || speakers.length < raw.length)
      console.warn('voz/voces.json: hay voces mal escritas; no se ofrecen.');
    return speakers;
  } catch {
    console.warn('voz/voces.json no se puede leer: revisa comas y comillas.');
    return [];
  }
}

export const SPEAKERS: readonly Speaker[] = load();
export const SPEAKER_IDS = SPEAKERS.map((s) => s.id);

export const speakerOf = (id: unknown): Speaker | null =>
  SPEAKERS.find((s) => s.id === id) ?? null;

/** La elegida; sin elegir (o si ya no existe), la primera de su género. */
export const speakerFor = (voice: {
  speaker?: string | null;
  gender: Speaker['gender'];
}): Speaker =>
  speakerOf(voice.speaker) ??
  SPEAKERS.find((s) => s.gender === voice.gender) ??
  SPEAKERS[0];
