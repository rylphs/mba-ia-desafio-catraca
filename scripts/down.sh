#!/usr/bin/env bash
# Stops and removes everything ./scripts/up.sh (and ./scripts/gates.sh) started.
# Usage: ./scripts/down.sh [--volumes]   (--volumes also deletes the database data)
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT="${COMPOSE_PROJECT_NAME:-catraca}"
VOLUMES=()
if [[ "${1:-}" == "--volumes" ]]; then VOLUMES=(--volumes); fi

echo "==> Derrubando o ambiente '${PROJECT}'..."
docker compose --profile test down --remove-orphans "${VOLUMES[@]}"
docker compose -p "${PROJECT}-gates" --profile test down --remove-orphans --volumes >/dev/null 2>&1 || true
echo "Ambiente '${PROJECT}' derrubado."
