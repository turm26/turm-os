#!/bin/sh
# Manda la última copia local a Google Drive, cifrada con age. Pensado para cron, después de la copia diaria.
# El paquete lleva la base, los adjuntos si los hay y el .env: con eso y la clave privada se rearma todo.
# Solo marca éxito si todo salió bien: Inicio avisa al propietario si deja de pasar.
set -eu
cd "$(dirname "$0")/.."
umask 077

setting() { sed -n "s/^$1=//p" .env | tail -n1; }

[ -f .env ] || { echo "Error: no está el archivo .env de Turm OS." >&2; exit 1; }
dir="data/backups"
status_dir="data/offsite-status"
recipient="$(setting OFFSITE_AGE_RECIPIENT)"
remote="$(setting OFFSITE_REMOTE)"
remote="${remote:-turm-os-drive:turm-os-copias}"
retention="$(setting OFFSITE_RETENTION_DAYS)"
retention="${retention:-30}"

case "$recipient" in
  age1*) ;;
  *) echo "Error: falta OFFSITE_AGE_RECIPIENT en .env. Corré ./scripts/offsite-key.sh en una Terminal." >&2; exit 1 ;;
esac

# Sin una copia de las últimas 26 horas algo anda mal: no se envía ni se borra nada de lo que está afuera.
dump="$(find "$dir" -name 'turmos-*.dump' -mmin -1560 2>/dev/null | sort | tail -n1)"
[ -n "$dump" ] || { echo "Error: no hay una copia local de las últimas 26 horas en $dir; no se envía ni se borra nada." >&2; exit 1; }
name="$(basename "$dump" .dump)"

# Lee la copia entera sin restaurarla: una dañada no tiene que salir como si fuera buena.
docker compose exec -T backup pg_restore --file=/dev/null "/backups/$name.dump" || { echo "Error: la copia $name está dañada; no se envía." >&2; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM
mkdir "$work/turm-os"
cp "$dump" "$work/turm-os/base.dump"
cp .env "$work/turm-os/env"
files="$dir/turmos-files-${name#turmos-}.tar.gz"
[ ! -f "$files" ] || cp "$files" "$work/turm-os/archivos.tar.gz"
# Cron corre como root sobre una carpeta que puede ser de otro usuario: sin safe.directory git se niega.
git -c safe.directory="$PWD" rev-parse HEAD > "$work/turm-os/version" 2>/dev/null || echo desconocida > "$work/turm-os/version"
(cd "$work/turm-os" && sha256sum -- * > "$work/sumas" && mv "$work/sumas" SHA256SUMS)

package="$name.tar.age"
tar -cf "$work/paquete.tar" -C "$work" turm-os
age -r "$recipient" -o "$work/$package" "$work/paquete.tar"

rclone copyto "$work/$package" "$remote/$package"
sent="$(rclone lsf "$remote" --include "$package" --format s)"
[ "$sent" = "$(wc -c < "$work/$package" | tr -d ' ')" ] || { echo "Error: el paquete no llegó completo a $remote." >&2; exit 1; }
rclone delete "$remote" --min-age "${retention}d" --include 'turmos-*.tar.age'

# La app lee solo este archivo, y corre con otro usuario.
mkdir -p "$status_dir"
chmod 755 "$status_dir"
date -u +%Y-%m-%dT%H:%M:%SZ > "$status_dir/.tmp"
chmod 644 "$status_dir/.tmp"
mv "$status_dir/.tmp" "$status_dir/ultimo-envio"
echo "Copia cifrada enviada: $remote/$package"
