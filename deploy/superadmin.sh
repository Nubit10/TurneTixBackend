#!/usr/bin/env bash
# Pone las credenciales del super administrador. Sirve para crearlo la primera vez y
# para cambiarlas cuando se quiera: cada vez que se ejecuta, quedan las de aquí abajo.
#
# Se copia fuera del código, para que la contraseña no llegue nunca a GitHub:
#   cp /srv/turnos-api/deploy/superadmin.sh /root/superadmin.sh && chmod 700 /root/superadmin.sh
#   nano /root/superadmin.sh        (cambiar las tres líneas)
#   bash /root/superadmin.sh
#
# Las sesiones que estaban abiertas con las credenciales anteriores se cierran. No se
# borra nada más: clientes, pagos y tickets siguen igual.

# ------------------------- LO QUE SE CAMBIA -------------------------
# Siempre entre comillas simples. La contraseña no puede llevar una comilla simple.
USUARIO='superadmin'
CLAVE='CAMBIAR-ESTA-CLAVE'
NOMBRE='Super administrador'
# --------------------------------------------------------------------

set -euo pipefail
APP=${TURNOS_API_DIR:-/srv/turnos-api}

[ "$CLAVE" != 'CAMBIAR-ESTA-CLAVE' ] || { echo "Primero cambie CLAVE en este archivo: $0"; exit 1; }
[ -f "$APP/.env" ] || { echo "No existe $APP/.env"; exit 1; }
[ -f "$APP/dist/main.js" ] || { echo "Falta compilar el Backend: npm run build en $APP"; exit 1; }

export PATH="/opt/node24/bin:$PATH"
export SA_USUARIO="$USUARIO" SA_CLAVE="$CLAVE" SA_NOMBRE="$NOMBRE"
cd "$APP"

# Con el usuario del servicio, no con root. En un equipo sin él, con quien lo corra.
CORRER=(node)
if [ "$(id -u)" -eq 0 ] && id turnos >/dev/null 2>&1; then
  CORRER=(sudo -H -u turnos --preserve-env=SA_USUARIO,SA_CLAVE,SA_NOMBRE "$(command -v node)")
fi

"${CORRER[@]}" - <<'FIN'
process.loadEnvFile('.env');
const { Client } = require('pg');
// Lo mismo que usa la API: así una clave puesta aquí entra igual que cualquier otra.
const { hashPassword } = require('./dist/auth/helpers/passwords');
const { databaseSsl } = require('./dist/common/helpers/startup');

const env = process.env;
const username = env.SA_USUARIO.trim().toLowerCase();
const password = env.SA_CLAVE;
const fullName = env.SA_NOMBRE.trim();

function salir(mensaje) {
  console.error(mensaje);
  process.exit(1);
}

async function main() {
  if (!/^[a-z0-9._-]{3,40}$/.test(username))
    salir('USUARIO: de 3 a 40 letras, números, punto, guion o guion bajo, sin espacios.');
  if (password.length < 8 || password.length > 200)
    salir('CLAVE: mínimo 8 caracteres.');
  if (fullName.length < 3 || fullName.length > 80)
    salir('NOMBRE: de 3 a 80 caracteres.');

  const db = new Client({
    host: env.DB_HOST,
    port: Number(env.DB_PORT || 5432),
    database: env.DB_NAME,
    user: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    ssl: databaseSsl((name) => env[name]),
  });
  await db.connect();
  try {
    const hash = await hashPassword(password);
    await db.query('BEGIN');
    const { rows } = await db.query(
      `SELECT id FROM users WHERE role = 'SUPER_ADMIN' ORDER BY "createdAt", id LIMIT 1 FOR UPDATE`,
    );
    if (rows.length) {
      // `credentialsVersion` sube: los ingresos anteriores dejan de valer.
      await db.query(
        `UPDATE users SET username = $1, password = $2, "fullName" = $3, "isActive" = true,
                "credentialsVersion" = "credentialsVersion" + 1, "updatedAt" = now()
          WHERE id = $4`,
        [username, hash, fullName, rows[0].id],
      );
    } else {
      await db.query(
        `INSERT INTO users (username, password, "fullName", role) VALUES ($1, $2, $3, 'SUPER_ADMIN')`,
        [username, hash, fullName],
      );
    }
    await db.query('COMMIT');
    console.log(
      `Listo: el super administrador ${rows.length ? 'quedó con las credenciales nuevas' : 'quedó creado'}. Usuario: ${username}`,
    );
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    if (error.code === '23505')
      salir(`El usuario "${username}" ya lo tiene otra cuenta. Ponga otro en USUARIO.`);
    if (error.code === '42P01')
      salir('La base no tiene tablas: falta correr scripts/sql/esquema-inicial.sql.');
    throw error;
  } finally {
    await db.end();
  }
}

main().catch((error) =>
  salir(
    error.code === 'ECONNREFUSED'
      ? `La base no responde en ${env.DB_HOST}:${env.DB_PORT}. ¿Está encendida?`
      : `No se pudo: ${error.message || error.code}`,
  ),
);
FIN
