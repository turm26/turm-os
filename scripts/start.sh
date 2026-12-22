#!/bin/sh
# Primera ejecución y arranques posteriores: ./scripts/start.sh
set -eu
cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo "Error: hace falta Docker con el plugin Compose. https://docs.docker.com/get-docker/" >&2
  exit 1
fi

if [ ! -f .env ]; then
  password="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
  sed -e "s/change-me/${password}/g" .env.example > .env
  chmod 600 .env
  echo "Creado .env con una contraseña aleatoria para la base. Revisá APP_URL y ANTHROPIC_API_KEY."
fi

mkdir -p data/postgres data/backups data/offsite-status

docker compose up -d --build

port="$(sed -n 's/^APP_PORT=//p' .env | head -n1)"
url="http://127.0.0.1:${port:-3100}/api/health"
echo "Esperando a la aplicación..."
attempt=0
while [ "$attempt" -lt 90 ]; do
  if curl -fsS "$url" >/dev/null 2>&1; then
    echo "Listo en $url"
    echo "Si es la primera vez, creá la cuenta del propietario:"
    echo "  docker compose exec app node dist/admin.mjs crear-propietario <correo> <nombre>"
    exit 0
  fi
  attempt=$((attempt + 1))
  sleep 2
done

echo "Error: la aplicación no respondió en 3 minutos. Últimos registros:" >&2
docker compose logs --tail=40 migrate app >&2
exit 1
