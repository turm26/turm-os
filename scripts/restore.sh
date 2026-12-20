#!/bin/sh
# Restaura una copia: ./scripts/restore.sh data/backups/turmos-AAAAMMDD-HHMMSS.dump
set -eu
cd "$(dirname "$0")/.."

file="${1:-}"
case "$file" in
  data/backups/turmos-*.dump | ./data/backups/turmos-*.dump) ;;
  *)
    echo "Uso: ./scripts/restore.sh data/backups/turmos-AAAAMMDD-HHMMSS.dump" >&2
    ls -1 data/backups/turmos-*.dump 2>/dev/null >&2 || true
    exit 1
    ;;
esac
[ -f "$file" ] || { echo "Error: no existe $file" >&2; exit 1; }

name="$(basename "$file")"
printf 'Esto REEMPLAZA todos los datos actuales de Turm OS por %s. Escribí RESTAURAR para seguir: ' "$name"
read -r answer
[ "$answer" = "RESTAURAR" ] || { echo "Cancelado."; exit 1; }

docker compose stop app worker
# Antes de pisar nada, una copia de lo que hay ahora.
docker compose exec -T backup sh /scripts/backup.sh
docker compose exec -T backup sh -c 'pg_restore --clean --if-exists --no-owner --single-transaction --dbname="$PGDATABASE" "$1"' sh "/backups/$name"
docker compose start app worker
echo "Restaurado desde $name. Antes de restaurar se guardó otra copia en data/backups."
