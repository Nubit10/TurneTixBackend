/**
 * La API de Turnetix en PM2, con el nombre `turnetix-api`:
 *   pm2 start deploy/pm2.config.cjs
 *
 * Las variables las lee la API de `.env`. Una sola copia: el tiempo real, los frenos
 * y la voz viven en la memoria del proceso.
 */
const fs = require('node:fs');
const path = require('node:path');

const carpeta = path.resolve(__dirname, '..');
const entorno = fs.readFileSync(path.join(carpeta, '.env'), 'utf8');
const puerto = /^PORT=["']?(\d+)/m.exec(entorno)?.[1];
if (!puerto) throw new Error('Falta PORT en .env (por ejemplo, PORT=3010)');

// Node propio: el de la VPS puede ser otro, y es el que usan los demás sistemas.
const nodePropio = '/opt/node24/bin/node';

module.exports = {
  apps: [
    {
      name: 'turnetix-api',
      cwd: carpeta,
      script: 'dist/main.js',
      interpreter: fs.existsSync(nodePropio) ? nodePropio : 'node',
      exec_mode: 'fork',
      instances: 1,
      restart_delay: 5000,
      env: { NODE_ENV: 'production', TZ: 'America/Bogota', PORT: puerto },
    },
  ],
};
