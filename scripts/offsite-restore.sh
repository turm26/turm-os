#!/bin/sh
# Abre una copia externa. Pide la clave privada sin mostrarla y no la guarda.
#   ./scripts/offsite-restore.sh probar [paquete]     Ensayo: restaura en una base descartable y aislada. No toca la app.
#   ./scripts/offsite-restore.sh preparar [paquete]   Servidor nuevo: deja el .env y la copia listos para arrancar.
# Sin paquete usa el último de Google Drive. También acepta un archivo .tar.age bajado a mano.
set -eu
cd "$(dirname "$0")/.."
umask 077

mode="${1:-}"
package="${2:-}"
case "$mode" in
  probar | preparar) ;;
  *) sed -n '2,5s/^# *//p' "$0" >&2; exit 1 ;;
esac
command -v age >/dev/null 2>&1 || { echo "Error: falta age (apt install age)." >&2; exit 1; }
if [ "$mode" = preparar ] && [ -f .env ]; then
  echo "Error: acá ya hay un .env. «preparar» es solo para un servidor nuevo; no se cambió nada." >&2
  exit 1
fi

work="$(mktemp -d)"
run="turm-os-ensayo-$$"
cleanup() {
  stty echo 2>/dev/null || true
  rm -rf "$work"
  if [ "$mode" = probar ]; then
    docker rm -f -v "$run" >/dev/null 2>&1 || true
    docker network rm "$run" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

if [ -n "$package" ] && [ -f "$package" ]; then
  cp "$package" "$work/paquete.tar.age"
else
  remote="${OFFSITE_REMOTE:-$(sed -n 's/^OFFSITE_REMOTE=//p' .env 2>/dev/null | tail -n1)}"
  remote="${remote:-turm-os-drive:turm-os-copias}"
  [ -n "$package" ] || package="$(rclone lsf "$remote" --include 'turmos-*.tar.age' | sort | tail -n1)"
  [ -n "$package" ] || { echo "Error: no hay copias en $remote." >&2; exit 1; }
  echo "Bajando $package de $remote..."
  rclone copyto "$remote/$package" "$work/paquete.tar.age"
fi

if [ -t 0 ]; then
  printf 'Pegá la clave de las copias y apretá Enter (no se ve al pegar): '
  stty -echo
  read -r key
  stty echo
  echo
else
  read -r key
fi
printf '%s\n' "$key" | age -d -i - -o "$work/paquete.tar" "$work/paquete.tar.age" || { echo "Error: esa clave no abre esta copia." >&2; exit 1; }
key=
tar -xf "$work/paquete.tar" -C "$work"
(cd "$work/turm-os" && sha256sum -c --quiet SHA256SUMS) || { echo "Error: el contenido no coincide con sus sumas." >&2; exit 1; }
version="$(cat "$work/turm-os/version")"
echo "Copia abierta y completa (versión $version)."

if [ "$mode" = preparar ]; then
  mkdir -p data/backups
  stamp="$(basename "$package" .tar.age)"
  case "$stamp" in turmos-*) ;; *) stamp="turmos-recuperada" ;; esac
  cp "$work/turm-os/base.dump" "data/backups/$stamp.dump"
  # El servicio backup lee esta carpeta con otro usuario según cómo esté montada.
  chmod 755 data data/backups
  chmod 640 "data/backups/$stamp.dump"
  [ ! -f "$work/turm-os/archivos.tar.gz" ] || cp "$work/turm-os/archivos.tar.gz" "data/backups/turmos-files-${stamp#turmos-}.tar.gz"
  cp "$work/turm-os/env" .env
  echo "Listos el .env y la copia. Para terminar:"
  [ "$version" = desconocida ] || echo "  git checkout $version"
  echo "  ./scripts/start.sh"
  echo "  ./scripts/restore.sh data/backups/$stamp.dump"
  exit 0
fi

# Red interna, sin puertos ni salida a internet; los datos viven en memoria y se van al terminar.
docker network create --internal "$run" >/dev/null
docker run -d --name "$run" --network "$run" --tmpfs /var/lib/postgresql/data -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=turmos postgres:17 >/dev/null
attempt=0
# Por TCP: durante la preparación inicial la imagen solo atiende por el socket local.
until docker exec "$run" pg_isready -q -h 127.0.0.1 -U turmos; do
  attempt=$((attempt + 1))
  [ "$attempt" -lt 60 ] || { echo "Error: la base de ensayo no arrancó." >&2; exit 1; }
  sleep 1
done
docker exec -i "$run" pg_restore -U turmos -d turmos --no-owner --exit-on-error --single-transaction < "$work/turm-os/base.dump"

MAIL_TOKEN_KEY="$(sed -n 's/^MAIL_TOKEN_KEY=//p' "$work/turm-os/env" | tail -n1)"
export MAIL_TOKEN_KEY
docker run --rm --network "$run" -e MAIL_TOKEN_KEY -e DATABASE_URL="postgres://turmos@$run:5432/turmos" turm-os-app node dist/admin.mjs verificar-copia
echo "Ensayo OK con $(basename "$package"). La base de ensayo se borra ahora; la app no se tocó."
