/**
 * Prueba el motor sin la API: dice un llamado inventado con cada voz, cuenta
 * cuánto tarda en este equipo y deja los audios para oírlos.
 *
 *   npm run voz:probar                                    en `voz/pruebas`
 *   npm run voz:probar -- /opt/turnetix-voz /tmp/pruebas  otra instalación y otra carpeta
 *   npm run voz:probar -- --voz "F1*0.5+F5*0.5"           una voz o mezcla que no está en voces.json
 */
import { fork } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const at = args.indexOf('--voz');
const [, tried] = at < 0 ? [] : args.splice(at, 2);
const dir = resolve(args[0] ?? HERE);
const output = resolve(args[1] ?? join(HERE, 'pruebas'));
const TEXT = 'María José Rodríguez, consultorio número 3.';
const VOICES = tried
  ? [{ id: tried.replaceAll('*', '-'), style: tried }]
  : JSON.parse(readFileSync(join(HERE, 'voces.json'), 'utf8'));

function wavOf(pcm, sampleRate) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(sampleRate, 24);
  head.writeUInt32LE(sampleRate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

const started = performance.now();
const motor = fork(join(HERE, 'motor.mjs'), [dir], { serialization: 'advanced' });
motor.once('exit', (code) => {
  if (code) {
    console.error('El motor no arrancó. ¿Ya corriste `npm run voz:instalar`?');
    process.exit(1);
  }
});
const answer = () => new Promise((done) => motor.once('message', done));

const { sampleRate } = await answer();
console.log(`Motor cargado en ${((performance.now() - started) / 1000).toFixed(1)} s`);
mkdirSync(output, { recursive: true });
for (const { id: name, style: voice } of VOICES) {
  const t0 = performance.now();
  motor.send({ id: name, text: TEXT, voice, speed: 1 });
  const { pcm } = await answer();
  if (!pcm) throw new Error(`No salió la voz de ${name}.`);
  writeFileSync(join(output, `${name}.wav`), wavOf(Buffer.from(pcm), sampleRate));
  console.log(
    `${name.padEnd(7)} ${((performance.now() - t0) / 1000).toFixed(2)} s en generarse, ${(pcm.length / 2 / sampleRate).toFixed(1)} s de audio`,
  );
}
console.log(`Audios en ${output}`);
motor.disconnect();
