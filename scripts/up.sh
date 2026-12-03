#!/usr/bin/env bash
# Brings the whole product up (database, app, migrations, seed) and waits until it is healthy.
set -euo pipefail
cd "$(dirname "$0")/.."

export WEB_PORT="${WEB_PORT:-3000}"
PROJECT="${COMPOSE_PROJECT_NAME:-catraca}"
URL="http://localhost:${WEB_PORT}"

echo "==> Subindo o ambiente '${PROJECT}' (porta ${WEB_PORT})..."
if ! docker compose up -d --build --wait --wait-timeout 180; then
  echo "!! O ambiente não ficou saudável. Últimas linhas de log:" >&2
  docker compose logs --tail 50 >&2 || true
  exit 1
fi

# Confirms from the host that the product answers (uses Node, available on the host).
if ! node -e "
  const url='${URL}/health'; const deadline=Date.now()+120000;
  (async()=>{ while(Date.now()<deadline){ try{ const r=await fetch(url); if(r.ok) process.exit(0);}catch{} await new Promise(r=>setTimeout(r,1000)); } process.exit(1); })();
"; then
  echo "!! ${URL}/health não respondeu em 120 s. Últimas linhas de log:" >&2
  docker compose logs --tail 50 >&2 || true
  exit 1
fi

cat <<INFO

Catraca no ar.
  Produto (\$WEB): ${URL}
  API     (\$API): ${URL}   (rotas em /api/partner, cabeçalho X-Api-Key: catraca-partner-key)

Contas da seed (senha: catraca123)
  Organizador A: org.a@catraca.dev
  Organizador B: org.b@catraca.dev
  Participante:  participante@catraca.dev

Derrubar: ./scripts/down.sh
INFO
