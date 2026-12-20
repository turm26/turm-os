#!/bin/sh
# Copia con pg_dump, más los archivos adjuntos si existe UPLOAD_DIR. Sin argumentos hace una copia; con --daemon, una al día.
# Usa las variables estándar PGHOST, PGUSER, PGPASSWORD y PGDATABASE.
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_HOUR="${BACKUP_HOUR:-3}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
BACKUP_POLL_SECONDS="${BACKUP_POLL_SECONDS:-60}"
HEARTBEAT="${BACKUP_HEARTBEAT:-/tmp/backup-alive}"

# Los adjuntos no están en la base: sin esto, una restauración los perdería.
backup_files() {
  [ -n "${UPLOAD_DIR:-}" ] && [ -d "$UPLOAD_DIR" ] || return 0
  [ -n "$(find "$UPLOAD_DIR" -type f 2>/dev/null | head -n1)" ] || return 0
  files="$BACKUP_DIR/turmos-files-$1.tar.gz"
  if tar -czf "$files.tmp" -C "$UPLOAD_DIR" .; then
    mv "$files.tmp" "$files"
    echo "Archivos copiados: $files"
    return 0
  fi
  rm -f "$files.tmp"
  echo "Error: falló la copia de los archivos adjuntos; la de la base de datos se conserva." >&2
  return 1
}

run_backup() {
  umask 027
  mkdir -p "$BACKUP_DIR"
  chmod 755 "$BACKUP_DIR"
  stamp="$(date -u +%Y%m%d-%H%M%S)"
  target="$BACKUP_DIR/turmos-$stamp.dump"
  # Se escribe a un temporal para que un fallo nunca deje una copia a medias.
  if pg_dump --format=custom --no-owner --file="$target.tmp"; then
    mv "$target.tmp" "$target"
    echo "Copia creada: $target"
    find "$BACKUP_DIR" \( -name 'turmos-*.dump' -o -name 'turmos-files-*.tar.gz' \) -mtime "+$BACKUP_RETENTION_DAYS" -delete
    backup_files "$stamp"
    return $?
  fi
  rm -f "$target.tmp"
  echo "Error: falló pg_dump; se conservan las copias anteriores." >&2
  return 1
}

if [ "${1:-}" != "--daemon" ]; then
  run_backup
  exit $?
fi

echo "Copias diarias a las ${BACKUP_HOUR}:00 UTC en $BACKUP_DIR (se conservan ${BACKUP_RETENTION_DAYS} días)."
while true; do
  touch "$HEARTBEAT"
  today="$(date -u +%Y%m%d)"
  hour="$(date -u +%H | sed 's/^0//')"
  has_any="$(find "$BACKUP_DIR" -name 'turmos-*.dump' 2>/dev/null | head -n1)"
  has_today="$(find "$BACKUP_DIR" -name "turmos-$today-*.dump" 2>/dev/null | head -n1)"
  # Si no hay ninguna copia todavía, hace la primera sin esperar a la hora fijada.
  if [ -z "$has_any" ] || { [ -z "$has_today" ] && [ "${hour:-0}" -ge "$BACKUP_HOUR" ]; }; then
    run_backup || true
  fi
  sleep "$BACKUP_POLL_SECONDS"
done
