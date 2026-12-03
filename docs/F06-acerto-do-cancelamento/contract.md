# Contrato de Avaliação: F06. Acerto do Cancelamento

## Pré-requisitos de Ambiente

- Clone limpo do commit avaliado, com working tree limpo. Host com Docker (Compose v2), Git, Node.js, `curl`, `jq` e `xargs`.
- Subir **com banco vazio**: `./scripts/down.sh --volumes && ./scripts/up.sh`. Derrubar no fim: `./scripts/down.sh --volumes`. Gates: `./scripts/gates.sh`.
- **Ambiente isolado (opcional):** para avaliar ao mesmo tempo que outra feature, exporte `COMPOSE_PROJECT_NAME=catraca-f06 WEB_PORT=3106 WEB=http://localhost:3106` antes de todos os comandos, inclusive os de subir e derrubar. Sem isso, valem o projeto `catraca` e a porta 3000.
- Contas da seed (senha `catraca123`): `org.a@catraca.dev` (A) e `participante@catraca.dev`. Chave de parceiro: `catraca-partner-key`.
- **Modo padrão:** o gateway roda com os atrasos reais (`0001` confirma e `0002` recusa em 2–5 s; `0003` aprova e `0004` recusa em 30–40 s). Nenhuma variável de ambiente do produto é alterada. Os itens C03 e C07 esperam até 45 s depois das compras.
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
  ed() { curl -s -o "$J/edit.html" -b $J/a -c $J/a -w "%{http_code}\n" -X POST "$WEB/organizer/events/$1/edit" \
      --data-urlencode "name=Outro $RUN" --data-urlencode "startsAt=$(day 40)" --data-urlencode "venue=Bar do Zé" \
      --data-urlencode "capacity=50" --data-urlencode "price=50,00"; }
  # cria e publica um evento do organizador A: $1=nome [$2=lotação, padrão 10] → imprime o id
  pub() { local id; id=$(idof "$(mk "$1" "$(day 30)" "${2:-10}" 100,00)"); act "$id" publish >/dev/null; echo "$id"; }
  # compra na vitrine pelo participante: $1=evento $2=cartão → imprime "ticketId code"
  buy() { curl -s -o /dev/null -b $J/p -c $J/p -X POST "$WEB/events/$1/purchase" --data-urlencode "cardNumber=$2";
      psqlc "select id || ' ' || code from tickets where event_id='$1' order by created_at desc limit 1"; }
  # compra pela API: $1=evento $2=cartão → imprime "ticketId code"
  pbuy() { curl -s -X POST "$WEB/api/partner/events/$1/purchases" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
      -d "{\"buyerEmail\":\"parceiro$RUN@example.com\",\"cardNumber\":\"$2\"}" | jq -r '"\(.ticketId) \(.code)"'; }
  # status de ingressos pela API: $@=ids → "status1 status2 …"
  pst() { local t; for t in "$@"; do curl -s -H "X-Api-Key: $KEY" "$WEB/api/partner/tickets/$t" | jq -r .status; done | tr '\n' ' '; echo; }
  # texto de uma linha de "Meus ingressos": $1=arquivo html $2=código
  rowof() { node -e 'const [f,c]=process.argv.slice(1);const h=require("fs").readFileSync(f,"utf8");const m=h.match(new RegExp("<tr[^>]*data-code=\""+c+"\"[\\s\\S]*?</tr>"));console.log(m?m[0].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim():"NO ROW")' "$1" "$2"; }
  login org.a@catraca.dev catraca123 $J/a; login participante@catraca.dev catraca123 $J/p
  ```
  As duas chamadas de `login` devem imprimir `302 …`.

## Itens

### C01 — Gates passam, com atomicidade e disputa compra × cancelamento
- **Tipo:** command
- **Passos:**
  ```bash
  ./scripts/gates.sh > $J/gates.log 2>&1; echo "exit=$?"
  grep -E "Test Files|Tests " $J/gates.log
  grep -oE "tests/settlement/[a-z-]+\.test\.ts" $J/gates.log | sort -u
  grep -oE "F06-AC06 rollback: event published, [0-9]+ tickets unchanged, occupied [0-9]+" $J/gates.log | sort -u
  grep -oE "cancel race round [0-9]+/20: [0-9]+ settled, [0-9]+ live" $J/gates.log | sort -u | wc -l
  grep -oE "cancel race round [0-9]+/20: [0-9]+ settled, [0-9]+ live" $J/gates.log | grep -vc ", 0 live"
  ```
- **Esperado:** `exit=0` sem falhas; pelo menos 2 arquivos em `tests/settlement/`; a linha `F06-AC06 rollback: event published, <n> tickets unchanged, occupied <n>`, com n ≥ 2 nos dois números; `20` rodadas da disputa, `0` delas com ingresso vivo (`pending`/`confirmed`) no evento cancelado.
- **Evidência:** resumo do Vitest, arquivos e linhas registradas.

### C02 — Cancelar acerta confirmado e pendente na mesma operação (F06-AC01, XF10)
- **Tipo:** ui + http + db
- **Passos:**
  ```bash
  E=$(pub "Acerto $RUN")
  read T1 C1 <<< "$(buy "$E" 4000000000000001)"; sleep 5.5
  read T2 C2 <<< "$(buy "$E" 4000000000000003)"
  pst $T1 $T2; psqlc "select occupied_seats from events where id='$E'"
  act "$E" cancel
  for i in $(seq 10); do S=$(pst $T1 $T2); echo "t=${i}s $S"; [ "$S" = "refunded cancelled " ] && break; sleep 1; done
  psqlc "select status, occupied_seats from events where id='$E'"
  curl -s -b $J/a "$WEB/organizer/events/$E" > $J/m.html
  grep -oE "Evento cancelado\. Ingressos confirmados foram estornados e pendentes foram cancelados\.|>Cancelado<|action=\"/organizer/events/$E/edit\"" $J/m.html | sort | uniq -c
  curl -s "$WEB/" | grep -c "Acerto $RUN"
  ed "$E"; act "$E" publish
  ```
- **Esperado:** antes: `confirmed pending` e `2`; cancelar → `302 http://localhost:<porta>/organizer/events/<E>`; já na primeira consulta `t=1s refunded cancelled`; banco `cancelled|0`; a gestão mostra uma vez o aviso `Evento cancelado. Ingressos confirmados foram estornados e pendentes foram cancelados.` e o status `Cancelado`, sem formulário de edição; vitrine `0`; edição → `409`; publicação → `409 ` (sem redirecionamento).
- **Evidência:** saídas acima.

### C03 — Respostas atrasadas do gateway não desfazem o acerto (F06-AC02, XF11)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "Atrasado $RUN"); T0=$(date +%s)
  read T3 C3 <<< "$(buy "$E" 4000000000000003)"; read T4 C4 <<< "$(buy "$E" 4000000000000004)"
  pst $T3 $T4
  act "$E" cancel >/dev/null; pst $T3 $T4
  sleep $(( 45 - ($(date +%s) - T0) ))
  echo "t=$(( $(date +%s) - T0 ))s $(pst $T3 $T4)"
  psqlc "select p.card_last4, p.result from payment_attempts p join tickets t on t.id = p.ticket_id where t.event_id='$E' order by p.card_last4"
  psqlc "select occupied_seats from events where id='$E'"
  curl -s -b $J/p "$WEB/my-tickets" > $J/my.html; rowof $J/my.html "$C3"; rowof $J/my.html "$C4"
  ```
- **Esperado:** `pending pending`; depois do cancelamento `cancelled cancelled`; aos 45 s `cancelled cancelled`; as duas respostas do gateway foram processadas e ignoradas: `0003|ignored` e `0004|ignored`; vagas `0`; as duas linhas de "Meus ingressos" com `Atrasado <RUN> … cancelado <código> R$ 100,00 não`.
- **Evidência:** saídas acima.

### C04 — Recusado continua recusado; check-in preservado no estorno (F06-AC03)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "Preserva $RUN")
  read TD CD <<< "$(buy "$E" 4000000000000002)"; read TC CC <<< "$(buy "$E" 4000000000000001)"; sleep 5.5
  psqlc "update tickets set checked_in_at = now() where id='$TC' and status='confirmed'"
  pst $TD $TC
  act "$E" cancel >/dev/null
  pst $TD $TC
  psqlc "select status, checked_in_at is not null from tickets where id in ('$TD','$TC') order by status"
  curl -s -H "X-Api-Key: $KEY" "$WEB/api/partner/tickets/$TC" | jq -c '{status, checkedIn}'
  ```
- **Esperado:** `UPDATE 1`; `declined confirmed`; depois do cancelamento `declined refunded`; banco `declined|f` e `refunded|t`; API `{"status":"refunded","checkedIn":true}`.
- **Evidência:** saídas acima.

### C05 — "Meus ingressos" mostra estornado e cancelado (F06-AC04, XF11)
- **Tipo:** ui
- **Passos:**
  ```bash
  E=$(pub "Meus $RUN")
  read T1 C1 <<< "$(buy "$E" 4000000000000001)"; sleep 5.5
  read T2 C2 <<< "$(buy "$E" 4000000000000003)"
  curl -s -b $J/p "$WEB/my-tickets" > $J/before.html; rowof $J/before.html "$C1"; rowof $J/before.html "$C2"
  act "$E" cancel >/dev/null
  curl -s -b $J/p "$WEB/my-tickets" > $J/after.html; rowof $J/after.html "$C1"; rowof $J/after.html "$C2"
  ```
- **Esperado:** antes: `… confirmado <C1> …` e `… pendente <C2> …`; depois: `Meus <RUN> <data> estornado <C1> R$ 100,00 não` e `Meus <RUN> <data> cancelado <C2> R$ 100,00 não`.
- **Evidência:** saídas acima.

### C06 — Evento cancelado fica fechado (F06-AC05, XF10)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "Fechado $RUN" 3)
  buy "$E" 4000000000000001 >/dev/null; act "$E" cancel >/dev/null
  psqlc "select status, occupied_seats from events where id='$E'"
  curl -s -o /dev/null -w "%{http_code}\n" "$WEB/events/$E"
  curl -s -o $J/buy.html -b $J/p -w "%{http_code}\n" -X POST "$WEB/events/$E/purchase" --data-urlencode "cardNumber=4000000000000001"; grep -o "Evento não disponível" $J/buy.html
  curl -s -w " %{http_code}\n" -X POST "$WEB/api/partner/events/$E/purchases" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
    -d '{"buyerEmail":"fechado@example.com","cardNumber":"4000000000000001"}'
  curl -s -H "X-Api-Key: $KEY" "$WEB/api/partner/events" | jq --arg e "$E" 'any(.[]; .id == $e)'
  ed "$E"; grep -o "Evento cancelado não pode ser alterado" $J/edit.html
  act "$E" publish; grep -o "Evento cancelado não pode ser alterado" $J/act.html
  act "$E" cancel; grep -o "Evento cancelado não pode ser alterado" $J/act.html
  psqlc "select count(*) from tickets where event_id='$E'"
  ```
- **Esperado:** `cancelled|0`; página pública `404`; compra na vitrine `404` com `Evento não disponível`; API `{"error":"event_not_available"} 404`; fora da listagem de parceiros (`false`); edição `409`, publicação `409 ` e novo cancelamento `409 `, todos com `Evento cancelado não pode ser alterado`; só o ingresso comprado antes do cancelamento existe (`1`).
- **Evidência:** saídas acima.

### C07 — Ingressos de parceiros são acertados como os da vitrine (XF12)
- **Tipo:** http
- **Passos:**
  ```bash
  E=$(pub "Parceiro $RUN")
  read T1 C1 <<< "$(pbuy "$E" 4000000000000001)"; sleep 5.5; T0=$(date +%s)
  read T2 C2 <<< "$(pbuy "$E" 4000000000000003)"
  pst $T1 $T2
  act "$E" cancel >/dev/null
  for i in $(seq 10); do S=$(pst $T1 $T2); echo "t=${i}s $S"; [ "$S" = "refunded cancelled " ] && break; sleep 1; done
  sleep $(( 45 - ($(date +%s) - T0) ))
  echo "t=$(( $(date +%s) - T0 ))s $(pst $T2)"
  psqlc "select result from payment_attempts where ticket_id='$T2'"
  curl -s -w " %{http_code}\n" -X POST "$WEB/api/partner/events/$E/purchases" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
    -d '{"buyerEmail":"depois@example.com","cardNumber":"4000000000000001"}'
  ```
- **Esperado:** `confirmed pending`; já na primeira consulta `t=1s refunded cancelled`; aos 45 s da compra pendente `cancelled`; a aprovação atrasada foi `ignored`; nova compra pela API → `{"error":"event_not_available"} 404`.
- **Evidência:** saídas acima.

### C08 — Compras simultâneas ao cancelamento nunca deixam ingresso vivo (Tratamento de Erros)
- **Tipo:** command + db
- **Passos:**
  ```bash
  for r in 1 2 3; do
    E=$(pub "Disputa $r $RUN" 30)
    ( seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -X POST "$WEB/api/partner/events/$E/purchases" \
        -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
        -d '{"buyerEmail":"corrida{}@example.com","cardNumber":"4000000000000001"}' > $J/race$r.txt ) &
    sleep 0.05; act "$E" cancel; wait
    sort $J/race$r.txt | uniq -c | tr '\n' ' '; echo
    psqlc "select (select count(*) from tickets where event_id='$E' and status in ('pending','confirmed')), (select count(*) from tickets where event_id='$E'), occupied_seats, status from events where id='$E'"
  done
  ```
- **Esperado:** em cada rodada: cancelamento `302 …`; as respostas da API são só `202` e `404` (somando 30); banco `0|<n>|0|cancelled`, onde `<n>` é o número de `202` (todo ingresso criado foi acertado).
- **Evidência:** saída das três rodadas.

## Mapeamento de Critérios

| Critério | Itens |
|---|---|
| F06-AC01 | C02 |
| F06-AC02 | C03 |
| F06-AC03 | C04 |
| F06-AC04 | C05 |
| F06-AC05 | C06 |
| F06-AC06 | C01 |
| XF10 [F02→F06] | C02, C06 |
| XF11 [F03→F06] | C03, C05 |
| XF12 [F04→F06] | C07 |

Item de suporte: C08 (compra concorrente durante o cancelamento, Tratamento de Erros do PRD).

## Não pertencem a este contrato

| Critério | Contrato dono |
|---|---|
| XF17 [F06→F07] | F07 |
