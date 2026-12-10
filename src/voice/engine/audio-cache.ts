/**
 * Caché LRU de audios por bytes, con vencimiento por entrada (SPEC-23;
 * monolito `lib/voz/cache-de-audio.ts`). El `Map` conserva el orden: lo
 * primero que sale es lo menos usado.
 *
 * Un llamado vive 15 min; lo precalentado (`Infinity`) espera a que lo
 * llamen, hasta el cambio de día de su negocio (`clear(tag)`). Al recortar
 * sale primero lo que tiene plazo: un llamado nuevo no le quita el audio a
 * quien sigue en la sala. Lo vencido se purga antes de medir.
 */
import type { VoiceAudio } from './encoder';

interface Entry {
  audio: VoiceAudio;
  expires: number;
  tag: string;
}

const hasDeadline = (e: Entry) => Number.isFinite(e.expires);

export class AudioCache {
  private entries = new Map<string, Entry>();
  private bytes = 0;

  constructor(
    private readonly maxBytes: number,
    private readonly now: () => number = Date.now,
  ) {}

  read(key: string): VoiceAudio | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.remove(key);
    if (entry.expires <= this.now()) return null;
    this.put(key, entry);
    return entry.audio;
  }

  /** `ttlMs` puede ser `Infinity`: dura hasta `clear`. */
  save(key: string, tag: string, audio: VoiceAudio, ttlMs: number) {
    this.remove(key);
    this.put(key, { audio, tag, expires: this.now() + ttlMs });
    this.trim();
  }

  renew(key: string, ttlMs: number) {
    const entry = this.entries.get(key);
    if (entry) entry.expires = this.now() + ttlMs;
  }

  /** Cabe `fraction` más del tope: lo precalentado no desplaza llamados. */
  hasRoom(fraction: number): boolean {
    this.purgeExpired();
    return this.bytes < this.maxBytes * fraction;
  }

  /** Cambio de día de ese negocio: nada de ayer queda en memoria. */
  clear(tag: string) {
    for (const [key, entry] of this.entries)
      if (entry.tag === tag) this.remove(key);
  }

  get size() {
    return this.bytes;
  }

  private put(key: string, entry: Entry) {
    this.entries.set(key, entry);
    this.bytes += entry.audio.bytes.byteLength;
  }

  private remove(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.bytes -= entry.audio.bytes.byteLength;
  }

  private purgeExpired() {
    const now = this.now();
    for (const [key, entry] of this.entries)
      if (entry.expires <= now) this.remove(key);
  }

  private trim() {
    this.purgeExpired();
    this.evictUntilFits(hasDeadline);
    this.evictUntilFits(() => true);
  }

  private evictUntilFits(evictable: (e: Entry) => boolean) {
    for (const [key, entry] of this.entries) {
      if (this.bytes <= this.maxBytes) return;
      if (evictable(entry)) this.remove(key);
    }
  }
}
