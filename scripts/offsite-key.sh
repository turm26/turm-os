#!/bin/sh
# Crea la clave que abre las copias externas. La corre el propietario en su propia Terminal, una sola vez.
# El servidor se queda solo con la parte pública: puede cerrar copias, pero no abrirlas.
set -eu
cd "$(dirname "$0")/.."

[ -t 0 ] && [ -t 1 ] || { echo "Error: corré este paso a mano en una Terminal (con ssh -t). La clave se muestra en pantalla." >&2; exit 1; }
command -v age-keygen >/dev/null 2>&1 || { echo "Error: falta age (apt install age)." >&2; exit 1; }
[ -f .env ] || { echo "Error: no está el archivo .env de Turm OS." >&2; exit 1; }
if grep -q '^OFFSITE_AGE_RECIPIENT=age1' .env; then
  echo "Error: ya hay una clave configurada. Las copias que ya salieron solo se abren con esa." >&2
  echo "Para cambiarla a propósito, vaciá OFFSITE_AGE_RECIPIENT en .env y conservá también la clave anterior." >&2
  exit 1
fi

trap 'stty echo 2>/dev/null || true' EXIT
trap 'exit 130' INT TERM

private="$(age-keygen 2>/dev/null | grep '^AGE-SECRET-KEY-')"
public="$(printf '%s\n' "$private" | age-keygen -y)"

echo
echo "Esta es la clave que abre las copias de Turm OS. Se muestra UNA sola vez y no queda en el servidor:"
echo
echo "  $private"
echo
echo "Guardala ahora en tu gestor de contraseñas, con el nombre «Turm OS: clave de las copias»."
echo "Sin ella nadie puede abrir las copias. No la mandes por chat ni por mail."
echo
printf 'Cuando la tengas guardada, copiala DESDE EL GESTOR, pegala acá y apretá Enter (no se ve al pegar): '
stty -echo
read -r typed
stty echo
echo
[ "$typed" = "$private" ] || { echo "No coincide. No se guardó nada: volvé a correr este paso." >&2; exit 1; }

umask 077
tmp="$(mktemp .env.XXXXXX)"
grep -v '^OFFSITE_AGE_RECIPIENT=' .env > "$tmp" || true
printf 'OFFSITE_AGE_RECIPIENT=%s\n' "$public" >> "$tmp"
# Se escribe sobre el mismo archivo para conservar su dueño y sus permisos.
cat "$tmp" > .env
rm -f "$tmp"

# Borra la pantalla y lo que se puede ver subiendo, para que la clave no quede a la vista.
printf '\033[2J\033[3J\033[H'
echo "Listo. La clave quedó comprobada y el servidor guardó solo la parte pública."
