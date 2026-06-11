#!/bin/bash
# Wrapper de inicio para producción de Medusa v2.
# medusa start busca medusa-config en el CWD; el build lo deja en .medusa/server/.
# Cambiamos al directorio .medusa/server/ para el start, pero cargamos el .env desde el
# directorio raíz del backend (donde está el archivo .env real).

set -e

BACKEND_DIR="$(cd "$(dirname "$0")" && pwd)"
SERVER_DIR="$BACKEND_DIR/.medusa/server"
MEDUSA_BIN="$BACKEND_DIR/../../node_modules/.bin/medusa"

# Cargar las variables de entorno desde el backend root (donde está .env)
if [ -f "$BACKEND_DIR/.env" ]; then
  set -o allexport
  source "$BACKEND_DIR/.env"
  set +o allexport
fi

# Ejecutar medusa start desde el directorio compilado
cd "$SERVER_DIR"
exec "$MEDUSA_BIN" start
