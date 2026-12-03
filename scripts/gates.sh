#!/usr/bin/env bash
# Runs the project gates (lint, typecheck, automated tests) in containers,
# against a disposable test database, in a separate Compose project.
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT="${COMPOSE_PROJECT_NAME:-catraca}-gates"
cleanup() { docker compose -p "$PROJECT" --profile test down --remove-orphans --volumes >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "==> Rodando os gates (projeto '${PROJECT}')..."
docker compose -p "$PROJECT" --profile test run --rm --build gates
echo "==> Gates OK"
