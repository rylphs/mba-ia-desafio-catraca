# Contrato de Avaliação: F07. Painel do Evento

## Pré-requisitos de Ambiente

- Clone limpo do commit avaliado, com working tree limpo. Host com Docker (Compose v2), Git, Node.js, `curl`, `jq`, `sed` e `xargs`.
- Subir **com banco vazio**: `./scripts/down.sh --volumes && ./scripts/up.sh`. Derrubar no fim: `./scripts/down.sh --volumes`. Gates: `./scripts/gates.sh`.
- **Ambiente isolado (opcional):** exporte `COMPOSE_PROJECT_NAME=<nome> WEB_PORT=<porta> WEB=http://localhost:<porta>` antes de todos os comandos, inclusive os de subir e derrubar. Sem isso, valem o projeto `catraca` e a porta 3000.
- Contas da seed (senha `catraca123`): `org.a@catraca.dev` (A), `org.b@catraca.dev` (B) e `participante@catraca.dev`. Chave de parceiro: `catraca-partner-key`.
- **Modo padrão:** o gateway roda com os atrasos reais (`0001` confirma e `0002` recusa em 2–5 s; `0003` fica pendente por 30–40 s). Os itens esperam 5,5 s depois das compras rápidas. Nenhuma variável de ambiente do produto é alterada.
- Cada item cria os próprios eventos e ingressos, com nomes únicos (sufixo `$RUN`).
- Funções auxiliares (definir no shell, na raiz do clone, depois da subida):
  ```bash
  export WEB=${WEB:-http://localhost:3000} KEY=catraca-partner-key RUN=$(date +%s) J=$(mktemp -d)
  login() { curl -s -o /dev/null -c "$3" -b "$3" -w "%{http_code} %{redirect_url}\n" \
      -X POST "$WEB/login" --data-urlencode "email=$1" --data-urlencode "password=$2"; }
  psqlc() { docker compose exec -T db psql -U catraca -d catraca -tAc "$1"; }
  day() { node -e "const d=new Date(Date.now()+($1)*864e5);console.log(d.toLocaleString('sv-SE',{timeZone:'America/Sao_Paulo'}).slice(0,10)+'T21:00')"; }
  idof() { echo "${1##*/}"; }
  mk() { curl -s -o /dev/null -b $J/a -c $J/a -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events" \
      --data-urlencode "name=$1" --data-urlencode "startsAt=$2" --data-urlencode "venue=Bar do Zé" \
      --data-urlencode "capacity=$3" --data-urlencode "price=$4"; }
  act() { curl -s -o "$J/act.html" -b $J/a -c $J/a -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events/$1/$2"; }
  # edita lotação e preço: $1=evento $2=nome $3=startsAt $4=lotação $5=preço
  ed() { curl -s -o "$J/edit.html" -b $J/a -c $J/a -w "%{http_code}\n" -X POST "$WEB/organizer/events/$1/edit" \
      --data-urlencode "name=$2" --data-urlencode "startsAt=$3" --data-urlencode "venue=Bar do Zé" \
      --data-urlencode "capacity=$4" --data-urlencode "price=$5"; }
  # cria e publica um evento do organizador A: $1=nome $2=startsAt $3=lotação $4=preço → imprime o id
  pub() { local id; id=$(idof "$(mk "$1" "$2" "$3" "$4")"); act "$id" publish >/dev/null; echo "$id"; }
  # compra na vitrine pelo participante: $1=evento $2=cartão → imprime o código do ingresso
  buy() { curl -s -o /dev/null -b $J/p -c $J/p -X POST "$WEB/events/$1/purchase" --data-urlencode "cardNumber=$2";
      psqlc "select code from tickets where event_id='$1' order by created_at desc limit 1"; }
  # números do painel extraídos de um arquivo HTML: confirmed=…;pending=…;checkins=…;available=…;revenue=…;refunded=…
  mof() { sed -nE 's/.*data-metric="([a-z]+)"[^>]*>([^<]*)<.*/\1=\2/p' "$1" | paste -sd';'; }
  # números do painel do evento $1, vistos pelo organizador A
  m() { curl -s -b $J/a "$WEB/organizer/events/$1" > $J/m.html; mof $J/m.html; }
  login org.a@catraca.dev catraca123 $J/a; login org.b@catraca.dev catraca123 $J/b; login participante@catraca.dev catraca123 $J/p
  ```
  As três chamadas de `login` devem imprimir `302 …`.

## Itens

### C01 — Gates passam com testes da F07
- **Tipo:** command
- **Passos:**
  ```bash
  ./scripts/gates.sh > $J/gates.log 2>&1; echo "exit=$?"
  grep -E "Test Files|Tests " $J/gates.log
  grep -oE "tests/dashboard/[a-z-]+\.test\.ts" $J/gates.log | sort -u
  ```
- **Esperado:** `exit=0` sem falhas; pelo menos 2 arquivos em `tests/dashboard/`.
- **Evidência:** resumo do Vitest e lista de arquivos.

### C02 — Seis números rotulados com data-metric (F07-AC01)
- **Tipo:** ui
- **Passos:**
  ```bash
  E=$(pub "Painel $RUN" "$(day 30)" 4 100,00)
  m "$E"
  for l in "Painel" "Confirmados" "Pendentes" "Check-ins" "Vagas disponíveis" "Receita" "Estornados"; do printf '%s=%s ' "$l" "$(grep -c ">$l<" $J/m.html)"; done; echo
  ```
- **Esperado:** `confirmed=0;pending=0;checkins=0;available=4;revenue=R$ 0,00;refunded=0`; cada rótulo aparece como texto de elemento (`=1` para todos).
- **Evidência:** saídas acima.

### C03 — Receita soma o valor pago pelos confirmados (F07-AC03, XF14)
- **Tipo:** ui + db
- **Passos:**
  ```bash
  N="Receita $RUN"; D=$(day 30); E=$(pub "$N" "$D" 10 100,00)
  buy "$E" 4000000000000001 >/dev/null; buy "$E" 4000000000000001 >/dev/null
  ed "$E" "$N" "$D" 10 150,00
  buy "$E" 4000000000000001 >/dev/null; buy "$E" 4000000000000002 >/dev/null; buy "$E" 4000000000000003 >/dev/null
  sleep 5.5
  psqlc "select status, price_paid_cents from tickets where event_id='$E' order by created_at" | paste -sd' '
  m "$E"
  ```
- **Esperado:** edição `302`; banco: `confirmed|10000 confirmed|10000 confirmed|15000 declined|15000 pending|15000`; painel `confirmed=3;pending=1;checkins=0;available=6;revenue=R$ 350,00;refunded=0`.
- **Evidência:** saídas acima.

### C04 — Pendentes cai quando o gateway responde (F07-AC06, XF14)
- **Tipo:** ui
- **Passos:**
  ```bash
  E=$(pub "Pendentes $RUN" "$(day 30)" 5 100,00)
  buy "$E" 4000000000000001 >/dev/null; m "$E"
  sleep 5.5; m "$E"
  ```
- **Esperado:** logo após a compra `confirmed=0;pending=1;checkins=0;available=4;revenue=R$ 0,00;refunded=0`; ao recarregar depois de 5,5 s `confirmed=1;pending=0;checkins=0;available=4;revenue=R$ 100,00;refunded=0`.
- **Evidência:** saídas acima.

### C05 — Check-ins vêm do check-in; Confirmados os inclui (F07-AC02, XF16)
- **Tipo:** ui
- **Passos:**
  ```bash
  E=$(pub "Check-ins $RUN" "$(day 30)" 5 100,00)
  C1=$(buy "$E" 4000000000000001); C2=$(buy "$E" 4000000000000001); sleep 5.5
  m "$E"
  curl -s -b $J/a -X POST "$WEB/organizer/events/$E/check-in" --data-urlencode "code=$C1" > $J/ci1.html
  sed -nE 's/.*data-checkin-result="[a-z_]+"[^>]*>([^<]*)<.*/\1/p' $J/ci1.html; mof $J/ci1.html
  curl -s -b $J/a -X POST "$WEB/organizer/events/$E/check-in" --data-urlencode "code=$C1" > $J/ci2.html
  sed -nE 's/.*data-checkin-result="[a-z_]+"[^>]*>([^<]*)<.*/\1/p' $J/ci2.html; mof $J/ci2.html
  m "$E"
  ```
- **Esperado:** antes: `confirmed=2;pending=0;checkins=0;available=3;revenue=R$ 200,00;refunded=0`; `Entrada liberada` e, na própria página de resposta, `confirmed=2;pending=0;checkins=1;available=3;revenue=R$ 200,00;refunded=0`; `Ingresso já utilizado` e os mesmos números (`checkins=1`, `confirmed=2`); ao recarregar, os mesmos números.
- **Evidência:** saídas acima.

### C06 — Vagas disponíveis segue a lotação e o cancelamento (F07-AC04, XF13)
- **Tipo:** ui + db
- **Passos:**
  ```bash
  N="Vagas $RUN"; D=$(day 30); E=$(pub "$N" "$D" 2 100,00)
  m "$E"
  buy "$E" 4000000000000003 >/dev/null; m "$E"
  ed "$E" "$N" "$D" 3 100,00; m "$E"
  psqlc "select capacity - occupied_seats from events where id='$E'"
  act "$E" cancel; m "$E"
  ```
- **Esperado:** `…;available=2;…`; com um pendente `confirmed=0;pending=1;checkins=0;available=1;revenue=R$ 0,00;refunded=0`; edição `302` e `…;available=2;…` (aumentou 1); banco `2` (igual ao painel); cancelar → `302 …` e `confirmed=0;pending=0;checkins=0;available=0;revenue=R$ 0,00;refunded=0`.
- **Evidência:** saídas acima.

### C07 — Estornados fora de Confirmados e Receita; acerto do cancelamento (F07-AC05, XF17)
- **Tipo:** ui
- **Passos:**
  ```bash
  E=$(pub "Estorno $RUN" "$(day 30)" 5 100,00)
  buy "$E" 4000000000000001 >/dev/null; sleep 5.5
  buy "$E" 4000000000000003 >/dev/null
  m "$E"
  act "$E" cancel; m "$E"
  ```
- **Esperado:** antes: `confirmed=1;pending=1;checkins=0;available=3;revenue=R$ 100,00;refunded=0`; cancelar → `302 …`; depois: `confirmed=0;pending=0;checkins=0;available=0;revenue=R$ 0,00;refunded=1`.
- **Evidência:** saídas acima.

### C08 — Vendas da API de parceiros contam no painel (XF15)
- **Tipo:** command + ui
- **Passos:**
  ```bash
  E=$(pub "Rajada painel $RUN" "$(day 30)" 5 100,00)
  seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" \
    -X POST "$WEB/api/partner/events/$E/purchases" \
    -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
    -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c
  for i in $(seq 10); do sleep 1; M=$(m "$E"); echo "t=${i}s $M"; case "$M" in confirmed=5\;*available=0\;*) break;; esac; done
  ```
- **Esperado:** `5 202` e `25 409`; em até 10 s, uma linha `t=<n>s confirmed=5;pending=0;checkins=0;available=0;revenue=R$ 500,00;refunded=0`.
- **Evidência:** saídas acima.

### C09 — Outro organizador não vê o painel (F07-AC07)
- **Tipo:** http
- **Passos:**
  ```bash
  E=$(pub "Privado $RUN" "$(day 30)" 5 100,00)
  buy "$E" 4000000000000001 >/dev/null
  curl -s -o $J/b.html -b $J/b -w "%{http_code}\n" "$WEB/organizer/events/$E"
  grep -o "Evento não encontrado" $J/b.html | head -1; grep -c "data-metric" $J/b.html
  ```
- **Esperado:** `404`; `Evento não encontrado`; `0`.
- **Evidência:** saídas acima.

## Mapeamento de Critérios

| Critério | Itens |
|---|---|
| F07-AC01 | C02 |
| F07-AC02 | C05 |
| F07-AC03 | C03 |
| F07-AC04 | C06 |
| F07-AC05 | C07 |
| F07-AC06 | C04 |
| F07-AC07 | C09 |
| XF13 [F02→F07] | C06 |
| XF14 [F03→F07] | C03, C04 |
| XF15 [F04→F07] | C08 |
| XF16 [F05→F07] | C05 |
| XF17 [F06→F07] | C07 |

Item de suporte: C01 (gates).

## Não pertencem a este contrato

Nenhum: todos os critérios cross-feature que citam a F07 terminam nela e pertencem a este contrato.
