/**
 * Instala el motor de voz (SPEC-53). Se corre UNA vez en cada equipo:
 *
 *   npm run voz:instalar                        en `voz/`, dentro de la API
 *   npm run voz:instalar -- /opt/turnetix-voz   en otra carpeta (VOICE_ENGINE_DIR)
 *
 * Descarga unos 400 MB del repositorio oficial de Supertone, de una versión
 * fija, y comprueba la huella (sha256) de cada archivo: si no coincide, no lo
 * instala. Sin llaves ni cuentas. Repetirlo solo baja lo que falte o esté
 * dañado. Después de esto el motor no vuelve a usar internet.
 */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const REVISION = '3cadd1ee6394adea1bd021217a0e650ede09a323';
const SOURCE = `https://huggingface.co/Supertone/supertonic-3/resolve/${REVISION}`;

const FILES = {
  LICENSE: '0d944a9110fed9a9602d60e0423a272903e7bd21ab060490774efc77c2275e9f',
  'onnx/tts.json': '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09',
  'onnx/unicode_indexer.json': '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f',
  'onnx/duration_predictor.onnx': 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db',
  'onnx/text_encoder.onnx': 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff',
  'onnx/vector_estimator.onnx': '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c',
  'onnx/vocoder.onnx': '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba',
  'voice_styles/F1.json': 'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2',
  'voice_styles/F2.json': '7c722c6a72707b1a77f035d67f0d1351ba187738e06f7683e8c72b1df3477fc6',
  'voice_styles/F3.json': '12f6ef2573baa2defa1128069cb59f203e3ab67c92af77b42df8a0e3a2f7c6ab',
  'voice_styles/F4.json': 'c2fa764c1225a76dfc3e2c73e8aa4f70d9ee48793860eb34c295fff01c2e032b',
  'voice_styles/F5.json': '45966e73316415626cf41a7d1c6f3b4c70dbc1ba2bee5c1978ef0ce33244fc8d',
  'voice_styles/M1.json': 'e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b',
  'voice_styles/M2.json': 'b76cbf62bac707c710cf0ae5aba5e31eea1a6339a9734bfae33ab98499534a50',
  'voice_styles/M3.json': 'ea1ac35ccb91b0d7ecad533a2fbd0eec10c91513d8951e3b25fbba99954e159b',
  'voice_styles/M4.json': 'ca8eefad4fcd989c9379032ff3e50738adc547eeb5e221b82593a6d7b3bac303',
  'voice_styles/M5.json': 'dd22b92740314321f8ae11c5e87f8dd60d060f15dd3a632b5adf77f471f77af2',
};

const HERE = dirname(fileURLToPath(import.meta.url));
const dir = resolve(process.argv[2] ?? HERE);
const model = join(dir, 'modelo');
const DONE = join(model, 'instalado.json');

async function hashOf(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function fetchFile(name, wanted) {
  const path = join(model, name);
  if (existsSync(path) && (await hashOf(path)) === wanted) {
    console.log(`  ya estaba   ${name}`);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.descarga`;
  const answer = await fetch(`${SOURCE}/${name}`);
  if (!answer.ok || !answer.body)
    throw new Error(`No se pudo descargar ${name} (${answer.status}).`);
  await pipeline(Readable.fromWeb(answer.body), createWriteStream(partial));
  if ((await hashOf(partial)) !== wanted) {
    rmSync(partial);
    throw new Error(`${name} llegó distinto del original: no se instaló.`);
  }
  renameSync(partial, path);
  console.log(`  descargado  ${name}`);
}

console.log(`Motor de voz en ${dir}\n\n1. Programa que lo corre (ONNX Runtime)`);
mkdirSync(model, { recursive: true });
rmSync(DONE, { force: true });
if (dir !== HERE)
  for (const name of ['package.json', 'package-lock.json'])
    copyFileSync(join(HERE, name), join(dir, name));
// Sin sus scripts: solo servirían para bajar lo de las tarjetas gráficas.
execSync('npm ci --ignore-scripts --no-audit --no-fund --loglevel=error', {
  cwd: dir,
  stdio: 'inherit',
});

console.log('\n2. Modelo y voces');
await Promise.all(Object.entries(FILES).map(([name, hash]) => fetchFile(name, hash)));
writeFileSync(DONE, JSON.stringify({ modelo: 'supertonic-3', revision: REVISION }));

console.log('\nListo. Reinicia la API; en su registro debe salir «Voz del servidor lista (Supertonic…)».');
if (dir !== HERE) console.log(`En el .env de la API: VOICE_ENGINE_DIR=${dir}`);
