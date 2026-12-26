#!/usr/bin/env bash
# Instala y enciende Turnetix completo (Backend y Frontend) con un solo comando, como root:
#   bash deploy/instalar.sh
#
# El Frontend se busca al lado de esta carpeta. Otra carpeta u otro dominio:
#   DOMINIO=turnos.ejemplo.com FRONTEND=/ruta bash deploy/instalar.sh
#
# Se puede repetir: si algo falla, se corrige y se corre otra vez. No borra datos, no
# cambia los .env que ya sirven y solo crea cosas llamadas `turnetix`: los demás
# sistemas de la VPS no se tocan.
set -Eeuo pipefail

DOMINIO=${DOMINIO:-demo.cliqcut.com}
BACK=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
FRONT=${FRONTEND:-$(dirname "$BACK")/TurneTiFrontend}
SUPERADMIN=/root/superadmin.sh
REGISTRO=/var/log/turnetix-instalar.log
PUERTO_WEB=3100
PUERTO_API=3010

paso() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
fallar() { printf '\n\033[1;31mNO SE PUDO: %s\033[0m\n' "$*"; exit 1; }
valor() { [ ! -f "$1" ] || sed -n "s/^$2=//p" "$1" | tail -n 1 | tr -d "\"'\r"; }
# Lo largo va al registro; si falla, se muestra el final.
callado() {
  "$@" >>"$REGISTRO" 2>&1 || { tail -n 30 "$REGISTRO"; fallar "$* (todo el detalle: $REGISTRO)"; }
}
esperar() {
  local _
  for _ in $(seq 1 60); do
    curl -fsS -o /dev/null --max-time 3 "$1" 2>/dev/null && return
    sleep 1
  done
  pm2 logs "$2" --lines 30 --nostream || true
  fallar "$2 no contesta."
}

principal() {
  trap 'fallar "falló la línea $LINENO. Copie lo que salió arriba."' ERR
  [ "$(id -u)" -eq 0 ] || fallar "Corra esto como root."
  [ -f "$FRONT/deploy/configurar-nginx.sh" ] || fallar "No encuentro el Frontend en $FRONT"
  command -v pm2 >/dev/null || fallar "Falta PM2: npm install -g pm2"
  unset NODE_ENV
  : >"$REGISTRO"
  chmod 600 "$REGISTRO"

  if [ ! -f "$SUPERADMIN" ]; then
    paso "Con qué va a entrar usted (superadministrador)"
    local usuario clave otra
    read -rp "Usuario: " usuario
    [[ "$usuario" =~ ^[A-Za-z0-9._-]{3,40}$ ]] || fallar "El usuario lleva de 3 a 40 letras o números, sin espacios."
    read -rsp "Contraseña (mínimo 8, no se ve al escribir): " clave; echo
    [[ ${#clave} -ge 8 && "$clave" != *"'"* ]] || fallar "La contraseña lleva mínimo 8 caracteres y ninguna comilla simple."
    read -rsp "Otra vez: " otra; echo
    [ "$clave" = "$otra" ] || fallar "Las contraseñas no coinciden."
  fi

  paso "1 de 7. Programas"
  local pid_web pid_api
  pid_web=$(pm2 pid turnetix-web 2>/dev/null | tail -n 1 || true)
  pid_api=$(pm2 pid turnetix-api 2>/dev/null | tail -n 1 || true)
  [[ "$pid_web" =~ ^[1-9] ]] || [ -z "$(ss -Hltn "sport = :$PUERTO_WEB")" ] || fallar "Otro programa usa el puerto $PUERTO_WEB."
  [[ "$pid_api" =~ ^[1-9] ]] || [ -z "$(ss -Hltn "sport = :$PUERTO_API")" ] || fallar "Otro programa usa el puerto $PUERTO_API."
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
  callado apt-get update -q
  # `--no-upgrade`: lo que usan los demás sistemas se queda en su versión.
  callado apt-get install -yq --no-upgrade curl xz-utils openssl ffmpeg nginx certbot cron
  if ! pg_lsclusters -h 2>/dev/null | grep -q online; then callado apt-get install -yq postgresql; fi
  if ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 24 ? 0 : 1)' 2>/dev/null; then
    [ -x /opt/node24/bin/node ] || instalar_node
    export PATH="/opt/node24/bin:$PATH"
  fi
  echo "Node $(node -v)"
  if ! swapon --show | grep -q .; then
    echo "Memoria de respaldo: 2 GB"
    if fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
      grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
    else
      rm -f /swapfile
      echo "No se pudo crear; se sigue sin ella."
    fi
  fi
  # Compilar sin memoria puede tumbar a los demás sistemas.
  local libre disco
  libre=$(awk '/^(MemAvailable|SwapFree):/ {s += $2} END {print int(s / 1024)}' /proc/meminfo)
  disco=$(df -Pm "$BACK" | awk 'NR == 2 {print $4}')
  [ "$libre" -ge 2000 ] || fallar "Quedan $libre MB de memoria y hacen falta 2000 para compilar."
  [ "$disco" -ge 4000 ] || fallar "Quedan $disco MB de disco y hacen falta 4000."

  paso "2 de 7. Variables de entorno"
  git -C "$FRONT" pull --ff-only
  escribir_entornos

  paso "3 de 7. Base de datos"
  preparar_base

  paso "4 de 7. Backend y voces (unos minutos)"
  cd "$BACK"
  [ -f node_modules/.package-lock.json ] || callado nice -n 19 npm ci --no-audit --no-fund
  callado nice -n 19 npm run build
  callado nice -n 19 npm run voz:instalar

  paso "5 de 7. Frontend (unos minutos)"
  cd "$FRONT"
  [ -f node_modules/.package-lock.json ] || callado nice -n 19 npm ci --no-audit --no-fund
  callado nice -n 19 npm run build

  paso "6 de 7. PM2 y superadministrador"
  callado pm2 startOrRestart "$BACK/deploy/pm2.config.cjs" --update-env
  esperar "http://127.0.0.1:$PUERTO_API/api/v1/integration/spec" turnetix-api
  callado pm2 startOrRestart "$FRONT/deploy/pm2.config.cjs" --update-env
  esperar "http://127.0.0.1:$PUERTO_WEB/auth/login" turnetix-web
  callado pm2 save
  if [ ! -f "$SUPERADMIN" ]; then
    (
      umask 077
      U=$usuario C=$clave B=$BACK awk -v q="'" '
        /^USUARIO=/ {print "USUARIO=" q ENVIRON["U"] q; next}
        /^CLAVE=/ {print "CLAVE=" q ENVIRON["C"] q; next}
        /^BACKEND=/ {print "BACKEND=" q ENVIRON["B"] q; next}
        {print}' "$BACK/deploy/superadmin.sh" >"$SUPERADMIN.parcial"
    )
    bash "$SUPERADMIN.parcial" || { rm -f "$SUPERADMIN.parcial"; fallar "No se creó el superadministrador."; }
    mv "$SUPERADMIN.parcial" "$SUPERADMIN"
  fi
  echo "0 2 * * * root bash $BACK/deploy/respaldar.sh >> /var/log/turnetix-respaldo.log 2>&1" >/etc/cron.d/turnetix

  paso "7 de 7. nginx y HTTPS"
  getent ahosts "$DOMINIO" >/dev/null ||
    fallar "$DOMINIO todavía no apunta a esta VPS. Cree el registro A en su proveedor del dominio y corra esto otra vez."
  bash "$FRONT/deploy/configurar-nginx.sh" "$BACK"

  paso "TODO LISTO"
  echo "Entre en https://$DOMINIO/auth/login"
  echo "Para cambiar su usuario o contraseña: nano $SUPERADMIN   y después   bash $SUPERADMIN"
  systemctl is-enabled pm2-root >/dev/null 2>&1 || echo "Falta que PM2 arranque con la VPS: pm2 startup   y después   pm2 save"
}

# Node 24 en su propia carpeta: el de la VPS no se cambia.
instalar_node() {
  local temporal archivo sitio=https://nodejs.org/dist/latest-v24.x
  temporal=$(mktemp -d)
  curl -fsSL "$sitio/SHASUMS256.txt" -o "$temporal/sumas"
  archivo=$(grep -oE "node-v24[0-9.]+-linux-$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')\.tar\.xz" "$temporal/sumas" | head -n 1)
  curl -fsSL "$sitio/$archivo" -o "$temporal/$archivo"
  (cd "$temporal" && grep " $archivo\$" sumas | sha256sum -c --quiet)
  mkdir -p /opt/node24
  tar -xJf "$temporal/$archivo" -C /opt/node24 --strip-components=1
  rm -rf "$temporal"
}

# Conserva el .env que ya es de esta instalación. Uno de otro lado (el del PC) se guarda
# como .anterior y se hace uno nuevo con las llaves de Cloudinary que tuviera.
escribir_entornos() {
  local env="$BACK/.env" web="$FRONT/.env.local" viejo
  umask 077
  if [ "$(valor "$env" STAGE)" = prod ] && [ "$(valor "$env" DB_NAME)" = turnetix ] &&
    [ "$(valor "$env" DB_USERNAME)" = turnetix ] && [ "$(valor "$env" PORT)" = "$PUERTO_API" ]; then
    echo "Backend: se conserva $env"
  else
    viejo=/dev/null
    if [ -f "$env" ]; then viejo="$env.anterior-$(date +%F-%H%M%S)"; mv "$env" "$viejo"; echo "El .env que había quedó en $viejo"; fi
    cat >"$env" <<FIN
STAGE=prod
PORT=$PUERTO_API
HOST=127.0.0.1
TRUST_PROXY=1
CORS_ORIGINS=https://$DOMINIO

DB_HOST=127.0.0.1
DB_PORT=$(cd / && sudo -u postgres psql -Atc 'show port')
DB_NAME=turnetix
DB_USERNAME=turnetix
DB_PASSWORD=$(openssl rand -hex 24)
DB_POOL=10

JWT_SECRET=$(openssl rand -hex 32)
JWT_EXPIRES_IN=2h
# Cifra los PIN de los médicos: guarde una copia y no la cambie nunca.
SECRETS_KEY=$(openssl rand -hex 32)

SUPPORT_FILES_DIR=/srv/turnetix-archivos

# Para subir logos, fotos y videos.
CLOUDINARY_CLOUD_NAME=$(sed -n 's/^CLOUDINARY_CLOUD_NAME=//p' "$viejo" | tail -n 1 | tr -d '\r')
CLOUDINARY_API_KEY=$(sed -n 's/^CLOUDINARY_API_KEY=//p' "$viejo" | tail -n 1 | tr -d '\r')
CLOUDINARY_API_SECRET=$(sed -n 's/^CLOUDINARY_API_SECRET=//p' "$viejo" | tail -n 1 | tr -d '\r')
FIN
    echo "Backend: se creó $env"
  fi
  mkdir -p /srv/turnetix-archivos

  if [ "$(valor "$web" NEXTAUTH_URL)" = "https://$DOMINIO" ] && [ "$(valor "$web" PORT)" = "$PUERTO_WEB" ] &&
    [ "$(valor "$web" TURNOS_API_URL)" = "http://127.0.0.1:$PUERTO_API" ] && [ -n "$(valor "$web" NEXTAUTH_SECRET)" ]; then
    echo "Frontend: se conserva $web"
  else
    if [ -f "$web" ]; then viejo="$web.anterior-$(date +%F-%H%M%S)"; mv "$web" "$viejo"; echo "El .env.local que había quedó en $viejo"; fi
    cat >"$web" <<FIN
PORT=$PUERTO_WEB
TURNOS_API_URL=http://127.0.0.1:$PUERTO_API
NEXTAUTH_URL=https://$DOMINIO
NEXT_PUBLIC_BASE_URL=https://$DOMINIO
NEXTAUTH_SECRET=$(openssl rand -hex 32)
FIN
    echo "Frontend: se creó $web"
  fi
  umask 022
}

# Un usuario y una base propios, los dos `turnetix`. Las tablas, solo si está vacía.
preparar_base() {
  local env="$BACK/.env" tablas
  local clave puerto
  clave=$(valor "$env" DB_PASSWORD)
  puerto=$(valor "$env" DB_PORT)
  [[ "$clave" =~ ^[A-Za-z0-9]+$ ]] || fallar "DB_PASSWORD, en $env, solo puede llevar letras y números."
  cd /
  if [ "$(sudo -u postgres psql -p "$puerto" -Atc "select 1 from pg_roles where rolname = 'turnetix'")" = 1 ]; then
    echo "alter role turnetix login password '$clave'" | sudo -u postgres psql -p "$puerto" -q
  else
    echo "create role turnetix login password '$clave'" | sudo -u postgres psql -p "$puerto" -q
  fi
  if [ "$(sudo -u postgres psql -p "$puerto" -Atc "select 1 from pg_database where datname = 'turnetix'")" != 1 ]; then
    sudo -u postgres createdb -p "$puerto" -O turnetix -T template0 -E UTF8 --locale=C.UTF-8 --locale-provider=icu --icu-locale=es-CO turnetix
  fi
  export PGPASSWORD=$clave
  local base=(psql -h 127.0.0.1 -p "$puerto" -U turnetix -d turnetix -v ON_ERROR_STOP=1)
  local contar="select count(*) from information_schema.tables where table_schema = 'public'"
  if [ "$("${base[@]}" -Atc "$contar")" = 0 ]; then
    callado "${base[@]}" -q -1 -f "$BACK/scripts/sql/esquema-inicial.sql"
  fi
  tablas=$("${base[@]}" -Atc "$contar")
  unset PGPASSWORD
  echo "Base turnetix lista: $tablas tablas"
}

principal "$@"
exit
