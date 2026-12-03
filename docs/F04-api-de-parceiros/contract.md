# Contrato de Avaliação: F04. API de Parceiros

## Pré-requisitos de Ambiente

- Clone limpo do commit avaliado, com working tree limpo. Host com Docker (Compose v2), Git, Node.js, `curl`, `jq` e `xargs`.
- Subir **com banco vazio**: `./scripts/down.sh --volumes && ./scripts/up.sh`. Derrubar no fim: `./scripts/down.sh --volumes`. Gates: `./scripts/gates.sh`.
- Endereços: `WEB=http://localhost:3000`, `API=http://localhost:3000`. Chave de parceiro: `catraca-partner-key` (a documentada no README). Contas da seed (senha `catraca123`): `org.a@catraca.dev` e `participante@catraca.dev`.
- **Modo padrão:** o gateway roda com os atrasos reais e nenhuma variável de ambiente é alterada.
- Cada item cria os próprios eventos (Organizador A, pela interface) com nomes únicos (sufixo `$RUN`).
- Funções auxiliares (definir no shell, na raiz do clone, depois da subida):
  ```bash
  export WEB=http://localhost:3000 API=http://localhost:3000 KEY=catraca-partner-key RUN=$(date +%s) J=$(mktemp -d)
  login() { curl -s -o /dev/null -c "$3" -b "$3" -w "%{http_code} %{redirect_url}\n" \
      -X POST "$WEB/login" --data-urlencode "email=$1" --data-urlencode "password=$2"; }
  psqlc() { docker compose exec -T db psql -U catraca -d catraca -tAc "$1"; }
  day() { node -e "const d=new Date(Date.now()+($1)*864e5);console.log(d.toLocaleString('sv-SE',{timeZone:'America/Sao_Paulo'}).slice(0,10)+'T21:00')"; }
  idof() { echo "${1##*/}"; }
  mk() { curl -s -o /dev/null -b "$1" -c "$1" -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events" \
      --data-urlencode "name=$2" --data-urlencode "startsAt=$3" --data-urlencode "venue=Bar do Zé" \
      --data-urlencode "capacity=$4" --data-urlencode "price=$5"; }
  act() { curl -s -o "$J/act.html" -b "$1" -c "$1" -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events/$2/$3"; }
  ed() { curl -s -o "$J/edit.html" -b "$1" -c "$1" -w "%{http_code}\n" -X POST "$WEB/organizer/events/$2/edit" \
      --data-urlencode "name=$3" --data-urlencode "startsAt=$4" --data-urlencode "venue=Bar do Zé" \
      --data-urlencode "capacity=$5" --data-urlencode "price=$6"; }
  pub() { local id; id=$(idof "$(mk $J/a "$1" "$2" "$3" "$4")"); act $J/a "$id" publish >/dev/null; echo "$id"; }
  buy() { curl -s -o "$J/buy.html" -b "$1" -c "$1" -w "%{http_code} %{redirect_url}\n" \
      -X POST "$WEB/events/$2/purchase" --data-urlencode "cardNumber=$3"; }
  # compra pela API: $1=evento $2=corpo JSON → imprime o status; corpo da resposta em $J/api.json
  pbuy() { curl -s -o "$J/api.json" -w "%{http_code}\n" -X POST "$API/api/partner/events/$1/purchases" \
      -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d "$2"; }
  body() { local e="$1"; printf '{"buyerEmail":"%s","cardNumber":"%s"}' "${2:-comprador$RUN@example.com}" "${3:-4000000000000001}"; }
  # item do evento $1 na listagem de parceiros (vazio se ausente)
  evj() { curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events" | jq -c --arg id "$1" '.[] | select(.id == $id)'; }
  tkt() { curl -s -H "X-Api-Key: $KEY" "$API/api/partner/tickets/$1"; }
  login org.a@catraca.dev catraca123 $J/a; login participante@catraca.dev catraca123 $J/p
  ```
  As duas chamadas de `login` devem imprimir `302 …`.

## Itens

### C01 — Gates passam com testes da F04
- **Tipo:** command
- **Passos:**
  ```bash
  ./scripts/gates.sh > $J/gates.log 2>&1; echo "exit=$?"
  grep -E "Test Files|Tests " $J/gates.log
  grep -oE "tests/partner/[a-z-]+\.test\.ts" $J/gates.log | sort -u
  ```
- **Esperado:** `exit=0` sem falhas; pelo menos 4 arquivos em `tests/partner/`.
- **Evidência:** resumo do Vitest e lista de arquivos.

### C02 — Listagem: só publicados, campos exatos (F04-AC01)
- **Tipo:** http + db
- **Passos:**
  ```bash
  D=$(day 30)
  ED=$(idof "$(mk $J/a "Rascunho $RUN" "$D" 3 100,00)")
  EP=$(pub "Publicado $RUN" "$D" 3 100,00)
  EC=$(pub "Cancelado $RUN" "$D" 3 100,00); act $J/a "$EC" cancel >/dev/null
  curl -s -D $J/h.txt -o $J/ev.json -w "%{http_code}\n" -H "X-Api-Key: $KEY" "$API/api/partner/events"
  grep -i "^content-type" $J/h.txt
  jq -c '[.[] | keys] | unique' $J/ev.json
  jq -r --arg d "$ED" --arg p "$EP" --arg c "$EC" '[any(.[]; .id == $d), any(.[]; .id == $p), any(.[]; .id == $c)] | @csv' $J/ev.json
  jq -c --arg p "$EP" '.[] | select(.id == $p)' $J/ev.json; echo "esperado startsAt: ${D}:00-03:00"
  ```
- **Esperado:**
  - status `200`;
  - `Content-Type: application/json; charset=utf-8`;
  - as chaves dos itens são exatamente `[["availableSeats","id","name","priceCents","startsAt"]]`;
  - presença na lista: `false,true,false` (rascunho, publicado, cancelado);
  - item publicado: `{"id":"<EP>","name":"Publicado <RUN>","startsAt":"<D>:00-03:00","priceCents":10000,"availableSeats":3}`.
- **Evidência:** saídas acima.

### C03 — Listagem acompanha o ciclo de vida do evento (XF05)
- **Tipo:** http
- **Passos:**
  ```bash
  N="Ciclo $RUN"; D=$(day 30); E=$(idof "$(mk $J/a "$N" "$D" 4 100,00)")
  echo "rascunho: [$(evj "$E")]"
  act $J/a "$E" publish >/dev/null; echo "publicado: $(evj "$E" | jq -c '{priceCents, availableSeats}')"
  ed $J/a "$E" "$N" "$D" 4 150,00; echo "preço novo: $(evj "$E" | jq -c '{priceCents, availableSeats}')"
  act $J/a "$E" cancel >/dev/null; echo "cancelado: [$(evj "$E")]"
  ```
- **Esperado:** `rascunho: []`; `publicado: {"priceCents":10000,"availableSeats":4}`; edição `302` e `preço novo: {"priceCents":15000,"availableSeats":4}`; `cancelado: []`.
- **Evidência:** saídas acima.

### C04 — Compra válida, sem vínculo com conta (F04-AC02, F04-AC08)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "API compra $RUN" "$(day 30)" 5 100,00)
  pbuy "$E" "$(body x PARTICIPANTE@catraca.dev 4000000000000001)"; cat $J/api.json; echo
  jq -r '[(.ticketId | test("^tkt_[a-z0-9]{12}$")), (.code | test("^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$")), .status, (keys | join(","))] | @csv' $J/api.json
  T=$(jq -r .ticketId $J/api.json); C=$(jq -r .code $J/api.json)
  psqlc "select channel, buyer_email, buyer_user_id is null, status from tickets where id='$T'"
  curl -s -b $J/p "$WEB/my-tickets" | grep -c "$C"
  ```
- **Esperado:** `202`; `true,true,"pending","code,status,ticketId"`; banco: `partner|participante@catraca.dev|t|pending`; o código não aparece em "Meus ingressos" do participante da seed (`0`).
- **Evidência:** saídas acima.

### C05 — Ordem dos erros da compra (F04-AC03)
- **Tipo:** http + db
- **Passos:**
  ```bash
  B=$(psqlc "select count(*) from tickets")
  X=evt_naoexiste00
  pbuy $X '{"cardNumber":"4000000000000001"}'; cat $J/api.json; echo
  pbuy $X '{"buyerEmail":"ana@","cardNumber":"4000000000000001"}'; cat $J/api.json; echo
  pbuy $X '{"buyerEmail":"ana@example.com","cardNumber":"123"}'; cat $J/api.json; echo
  pbuy $X 'isto não é json'; cat $J/api.json; echo
  pbuy $X "$(body)"; cat $J/api.json; echo
  ED=$(idof "$(mk $J/a "Rascunho API $RUN" "$(day 30)" 2 100,00)"); pbuy "$ED" "$(body)"; cat $J/api.json; echo
  EC=$(pub "Cancelado API $RUN" "$(day 30)" 2 100,00); act $J/a "$EC" cancel >/dev/null; pbuy "$EC" "$(body)"; cat $J/api.json; echo
  ES=$(pub "Esgotado API $RUN" "$(day 30)" 1 100,00); pbuy "$ES" "$(body)" >/dev/null; pbuy "$ES" "$(body)"; cat $J/api.json; echo
  echo "$B $(psqlc "select count(*) from tickets")"
  ```
- **Esperado:** as quatro primeiras → `422` `{"error":"invalid_request"}`. Corpo válido para evento inexistente, rascunho e cancelado → `404` `{"error":"event_not_available"}` cada. Evento esgotado → `409` `{"error":"sold_out"}`. A contagem de ingressos cresce exatamente `1`: só a compra que esgotou o evento.
- **Evidência:** saídas acima.

### C06 — Consulta de ingresso (F04-AC04)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "API consulta $RUN" "$(day 30)" 2 100,00)
  pbuy "$E" "$(body)" >/dev/null; T=$(jq -r .ticketId $J/api.json); C=$(jq -r .code $J/api.json)
  curl -s -o $J/t.json -w "%{http_code}\n" -H "X-Api-Key: $KEY" "$API/api/partner/tickets/$T"; cat $J/t.json; echo
  jq -r --arg c "$C" --arg e "$E" '[(keys | join(",")), (.code == $c), (.eventId == $e), .status, .checkedIn] | @csv' $J/t.json
  curl -s -w "\n%{http_code}\n" -H "X-Api-Key: $KEY" "$API/api/partner/tickets/tkt_naoexiste00"
  ```
- **Esperado:** `200`; `"checkedIn,code,eventId,status,ticketId",true,true,"pending",false`; id desconhecido → `{"error":"ticket_not_found"}` e `404`.
- **Evidência:** saídas acima.

### C07 — Chave obrigatória antes de qualquer outra verificação; só JSON (F04-AC05)
- **Tipo:** http
- **Passos:**
  ```bash
  E=$(pub "API chave $RUN" "$(day 30)" 2 100,00)
  for k in "" "X-Api-Key: errada"; do
    h=(); [ -n "$k" ] && h=(-H "$k")
    curl -s -w " %{http_code}\n" "${h[@]}" "$API/api/partner/events"
    curl -s -w " %{http_code}\n" "${h[@]}" -X POST -H "Content-Type: application/json" -d 'isto não é json' "$API/api/partner/events/evt_naoexiste00/purchases"
    curl -s -w " %{http_code}\n" "${h[@]}" -X POST -H "Content-Type: application/json" -d "$(body)" "$API/api/partner/events/$E/purchases"
    curl -s -w " %{http_code}\n" "${h[@]}" "$API/api/partner/tickets/tkt_naoexiste00"
    curl -s -w " %{http_code}\n" "${h[@]}" "$API/api/partner/rota-inexistente"
  done
  curl -s -D $J/h.txt -w " %{http_code}\n" -H "X-Api-Key: $KEY" "$API/api/partner/rota-inexistente"; grep -i "^content-type" $J/h.txt
  curl -s -D $J/h2.txt -o /dev/null "$API/api/partner/events"; grep -i "^content-type" $J/h2.txt
  psqlc "select count(*) from tickets where event_id='$E'"
  ```
- **Esperado:** as 10 primeiras respostas (sem chave e com chave errada, nas três rotas, com corpo inválido e em rota desconhecida) → `{"error":"unauthorized"} 401`. Com a chave, a rota desconhecida → `{"error":"not_found"} 404`. Os dois `Content-Type` são `application/json; charset=utf-8`. Nenhum ingresso criado (`0`).
- **Evidência:** saídas acima.

### C08 — Rajada de 30 compras simultâneas pela API (F04-AC06)
- **Tipo:** command + db
- **Passos:**
  ```bash
  for r in 1 2; do
    E=$(pub "Rajada API $r $RUN" "$(day 30)" 5 100,00)
    seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" \
      -X POST "$API/api/partner/events/$E/purchases" \
      -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
      -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c
    psqlc "select occupied_seats, (select count(*) from tickets where event_id='$E') from events where id='$E'"
  done
  ```
- **Esperado:** em cada uma das duas rodadas: `5 202` e `25 409`, e banco `5|5`.
- **Evidência:** saída das duas rodadas.

### C09 — Recusa lenta libera a vaga na listagem (F04-AC07)
- **Tipo:** http
- **Passos:**
  ```bash
  E=$(pub "API lenta $RUN" "$(day 30)" 3 100,00)
  evj "$E" | jq -c '{availableSeats}'
  pbuy "$E" "$(body x lenta$RUN@example.com 4000000000000004)"; T=$(jq -r .ticketId $J/api.json)
  tkt "$T" | jq -c '{status}'; evj "$E" | jq -c '{availableSeats}'
  sleep 41
  tkt "$T" | jq -c '{status}'; evj "$E" | jq -c '{availableSeats}'
  ```
- **Esperado:** `{"availableSeats":3}`; `202`; `{"status":"pending"}` e `{"availableSeats":2}`; depois de 41 s: `{"status":"declined"}` e `{"availableSeats":3}`.
- **Evidência:** saídas acima.

### C10 — Vitrine e API compartilham vagas e ciclo de vida (XF06)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "Dois canais $RUN" "$(day 30)" 2 100,00)
  buy $J/p "$E" 4000000000000001
  TS=$(psqlc "select id from tickets where event_id='$E' and channel='showcase'")
  pbuy "$E" "$(body)"; evj "$E" | jq -c '{availableSeats}'
  pbuy "$E" "$(body)"; cat $J/api.json; echo
  curl -s "$WEB/events/$E" | grep -oE "Ingressos esgotados|action=\"/events/$E/purchase\"" | sort -u
  tkt "$TS" | jq -c '{ticketId, status}'
  sleep 5.5; tkt "$TS" | jq -c '{status, checkedIn}'
  ```
- **Esperado:** vitrine → `302 …/my-tickets`; API → `202`; `{"availableSeats":0}`; a próxima compra pela API → `409` `{"error":"sold_out"}`; a vitrine mostra `Ingressos esgotados`, sem formulário; o ingresso da vitrine consultado pela API → `{"ticketId":"<TS>","status":"pending"}`; depois de 5,5 s → `{"status":"confirmed","checkedIn":false}`.
- **Evidência:** saídas acima.

## Mapeamento de Critérios

| Critério | Itens |
|---|---|
| F04-AC01 | C02 |
| F04-AC02 | C04 |
| F04-AC03 | C05 |
| F04-AC04 | C06 |
| F04-AC05 | C07 |
| F04-AC06 | C08 |
| F04-AC07 | C09 |
| F04-AC08 | C04 |
| XF05 [F02→F04] | C03 |
| XF06 [F03→F04] | C10 |

Item de suporte: C01 (gates).

## Não pertencem a este contrato

| Critério | Contrato dono |
|---|---|
| XF09 [F04→F05] | F05 |
| XF12 [F04→F06] | F06 |
| XF15 [F04→F07] | F07 |
