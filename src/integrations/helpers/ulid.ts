import { randomBytes } from 'node:crypto';

/** ULID (Crockford base 32): 10 de tiempo + 16 al azar, ordenable como texto. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
let lastTime = 0;
let lastRandom: number[] = [];

export function ulid(now = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  let random: number[];
  if (now === lastTime) {
    // Mismo milisegundo: se incrementa para seguir ordenado.
    random = [...lastRandom];
    for (let i = random.length - 1; i >= 0; i--) {
      if (random[i] < 31) {
        random[i]++;
        break;
      }
      random[i] = 0;
    }
  } else {
    const bytes = randomBytes(16);
    random = [...bytes].map((b) => b % 32);
  }
  lastTime = now;
  lastRandom = random;
  return `evt_${time}${random.map((n) => CROCKFORD[n]).join('')}`;
}

export const EVENT_ID = /^evt_[0-9A-HJKMNP-TV-Z]{26}$/;
