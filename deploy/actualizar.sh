#!/usr/bin/env bash
# Trae la última versión de la API de Turnetix y la pone en marcha:
#   bash deploy/actualizar.sh
#
# Si la versión nueva pide cambios en la base, se dicen sus archivos, en orden:
#   bash deploy/actualizar.sh spec67-algo.sql spec68-otro.sql
#
# Hace una copia de la base antes de tocarla y solo reinicia `turnetix-api`. Después
# se actualiza el Frontend con su propio deploy/actualizar.sh.
set -euo pipefail

valor() { sed -n "s/^$1=//p" .env | tail -n 1 | tr -d "\"'\r"; }

# Dentro de una función: `git pull` puede cambiar este mismo archivo mientras corre.
principal() {
  cd "$(dirname "$(readlink -f "$0")")/.."
  export PATH="/opt/node24/bin:$PATH"

  echo "==> Código"
  git pull --ff-only
  local sql
  for sql in "$@"; do
    [ -f "scripts/sql/$sql" ] || { echo "No existe scripts/sql/$sql"; exit 1; }
  done

  echo "==> Dependencias y compilación"
  nice -n 19 npm ci --no-audit --no-fund
  nice -n 19 npm run build

  echo "==> Copia de la base"
  trap 'echo "ALGO FALLÓ y la API pudo quedar APAGADA. La copia de antes está en /var/backups/turnetix."' ERR
  pm2 stop turnetix-api
  bash deploy/respaldar.sh
  for sql in "$@"; do
    echo "==> Base: $sql"
    PGPASSWORD=$(valor DB_PASSWORD) psql -q -v ON_ERROR_STOP=1 -h "$(valor DB_HOST)" -p "$(valor DB_PORT)" \
      -U "$(valor DB_USERNAME)" -d "$(valor DB_NAME)" -f "scripts/sql/$sql"
  done

  echo "==> Encender"
  pm2 startOrRestart deploy/pm2.config.cjs --update-env
  trap - ERR
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null --max-time 3 "http://127.0.0.1:$(valor PORT)/api/v1/integration/spec"; then
      echo "Listo: la API está en marcha."
      return
    fi
    sleep 1
  done
  echo "La API no contesta. Revise: pm2 logs turnetix-api --lines 50"
  exit 1
}
principal "$@"
exit
