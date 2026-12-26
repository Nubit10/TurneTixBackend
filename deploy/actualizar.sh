#!/usr/bin/env bash
# Trae la última versión de la API y la pone en marcha. Como root:
#   bash /srv/turnos-api/deploy/actualizar.sh
#
# Si la versión nueva pide cambios en la base, se dicen sus archivos, en orden:
#   bash /srv/turnos-api/deploy/actualizar.sh spec67-algo.sql spec68-otro.sql
#
# Siempre hace una copia de la base antes de tocarla. Después se actualiza el
# Frontend con su propio deploy/actualizar.sh.
set -euo pipefail

APP=/srv/turnos-api
ENTORNO="$APP/.env"

[ "$(id -u)" -eq 0 ] || { echo "Ejecute como root (o con sudo)."; exit 1; }

como_turnos() { sudo -H -u turnos bash -c "export PATH=/opt/node24/bin:\$PATH; cd '$APP' && $*"; }
valor() { sed -n "s/^$1=//p" "$ENTORNO" | tail -n 1 | tr -d "\"'\r"; }

echo "==> Código"
como_turnos "git pull --ff-only origin main"
for sql in "$@"; do
  [ -f "$APP/scripts/sql/$sql" ] || { echo "No existe scripts/sql/$sql"; exit 1; }
done

echo "==> Dependencias y compilación"
como_turnos "npm ci --no-audit --no-fund"
como_turnos "npm run build"

echo "==> Copia de la base"
systemctl stop turnos-api
trap 'echo "ALGO FALLÓ y la API quedó APAGADA. La copia de antes está en /var/backups/turnetix."' ERR
bash "$APP/deploy/respaldar.sh"

for sql in "$@"; do
  echo "==> Base: $sql"
  PGPASSWORD=$(valor DB_PASSWORD) psql -q -v ON_ERROR_STOP=1 -h "$(valor DB_HOST)" -p "$(valor DB_PORT)" \
    -U "$(valor DB_USERNAME)" -d "$(valor DB_NAME)" -f "$APP/scripts/sql/$sql"
done

echo "==> Encender"
install -m 644 "$APP/deploy/turnos-api.service" /etc/systemd/system/turnos-api.service
systemctl daemon-reload
systemctl start turnos-api
trap - ERR
for _ in $(seq 1 30); do
  if curl -fsS -o /dev/null --max-time 3 "http://127.0.0.1:$(valor PORT)/api/v1/integration/spec"; then
    echo "Listo: la API está en marcha."
    exit 0
  fi
  sleep 1
done
echo "La API no contesta. Revise: journalctl -u turnos-api -n 50"
exit 1
