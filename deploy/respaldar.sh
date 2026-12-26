#!/usr/bin/env bash
# Copia de la base y de los archivos del soporte. Como root:
#   bash deploy/respaldar.sh
#
# Deja las de los últimos 14 días en /var/backups/turnetix. Están en la misma VPS:
# hay que llevarse una afuera cada cierto tiempo (docs/despliegue.md del Frontend).
set -euo pipefail
umask 077

ENTORNO="$(dirname "$(readlink -f "$0")")/../.env"
DESTINO=/var/backups/turnetix
DIAS=14

[ "$(id -u)" -eq 0 ] || { echo "Ejecute como root (o con sudo)."; exit 1; }

valor() { sed -n "s/^$1=//p" "$ENTORNO" | tail -n 1 | tr -d "\"'\r"; }

mkdir -p "$DESTINO"
MARCA=$(date +%F-%H%M%S)
BASE="$DESTINO/base-$MARCA.dump"

PGPASSWORD=$(valor DB_PASSWORD) pg_dump -Fc -h "$(valor DB_HOST)" -p "$(valor DB_PORT)" \
  -U "$(valor DB_USERNAME)" -f "$BASE.parcial" "$(valor DB_NAME)"
# Una copia que no se puede leer no es una copia.
pg_restore -l "$BASE.parcial" >/dev/null
mv "$BASE.parcial" "$BASE"

ARCHIVOS=$(valor SUPPORT_FILES_DIR)
if [ -n "$ARCHIVOS" ] && [ -d "$ARCHIVOS" ]; then
  tar -czf "$DESTINO/soporte-$MARCA.tar.gz" -C "$ARCHIVOS" .
fi

find "$DESTINO" -type f \( -name 'base-*' -o -name 'soporte-*' \) -mtime +"$DIAS" -delete
echo "Copia lista: $BASE ($(du -h "$BASE" | cut -f1))"
