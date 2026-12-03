# Contrato de Avaliação: F05. Check-in

## Pré-requisitos de Ambiente

- Clone limpo do commit avaliado, com working tree limpo. Host com Docker (Compose v2), Git, Node.js, `curl`, `jq`, `sed` e `xargs`.
- Subir **com banco vazio**: `./scripts/down.sh --volumes && ./scripts/up.sh`. Derrubar no fim: `./scripts/down.sh --volumes`. Gates: `./scripts/gates.sh`.
- **Ambiente isolado (opcional):** para avaliar ao mesmo tempo que outra feature, exporte `COMPOSE_PROJECT_NAME=catraca-f05 WEB_PORT=3105 WEB=http://localhost:3105` antes de todos os comandos, inclusive os de subir e derrubar. Sem isso, valem o projeto `catraca` e a porta 3000.
- Contas da seed (senha `catraca123`): `org.a@catraca.dev` (A), `org.b@catraca.dev` (B) e `participante@catraca.dev`. Chave de parceiro: `catraca-partner-key`.
- **Modo padrão:** o gateway roda com os atrasos reais (cartão `4000000000000001` confirma em 2–5 s; os itens esperam 5,5 s). Nenhuma variável de ambiente do produto é alterada.
- Cada item cria os próprios eventos e ingressos, com nomes únicos (sufixo `$RUN`).
- Funções auxiliares (definir no shell, na raiz do clone, depois da subida):
  ```bash
  export WEB=${WEB:-http://localhost:3000} KEY=catraca-partner-key RUN=$(date +%s) J=$(mktemp -d)
  login() { curl -s -o /dev/null -c "$3" -b "$3" -w "%{http_code} %{redirect_url}\n" \
      -X POST "$WEB/login" --data-urlencode "email=$1" --data-urlencode "password=$2"; }
  psqlc() { docker compose exec -T db psql -U catraca -d catraca -tAc "$1"; }
  day() { node -e "const d=new Date(Date.now()+($1)*864e5);console.log(d.toLocaleString('sv-SE',{timeZone:'America/Sao_Paulo'}).slice(0,10)+'T21:00')"; }
  idof() { echo "${1##*/}"; }
  mk() { curl -s -o /dev/null -b "$1" -c "$1" -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events" \
      --data-urlencode "name=$2" --data-urlencode "startsAt=$3" --data-urlencode "venue=Bar do Zé" \
      --data-urlencode "capacity=$4" --data-urlencode "price=$5"; }
  act() { curl -s -o "$J/act.html" -b "$1" -c "$1" -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events/$2/$3"; }
  # cria e publica um evento: $1=jar do organizador $2=nome → imprime o id (lotação 10, R$ 100,00, daqui a 30 dias)
  pub() { local id; id=$(idof "$(mk "$1" "$2" "$(day 30)" 10 100,00)"); act "$1" "$id" publish >/dev/null; echo "$id"; }
  # compra na vitrine pelo participante: $1=evento $2=cartão → imprime o código do ingresso criado
  buy() { curl -s -o /dev/null -b $J/p -c $J/p -X POST "$WEB/events/$1/purchase" --data-urlencode "cardNumber=$2";
      psqlc "select code from tickets where event_id='$1' order by created_at desc limit 1"; }
  # compra pela API: $1=evento $2=cartão → imprime "ticketId code"
  pbuy() { curl -s -X POST "$WEB/api/partner/events/$1/purchases" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
      -d "{\"buyerEmail\":\"parceiro$RUN@example.com\",\"cardNumber\":\"$2\"}" | jq -r '"\(.ticketId) \(.code)"'; }
  # check-in: $1=jar $2=evento $3=código digitado → imprime "status mensagem"; página em $J/ci.html
  ci() { local s; s=$(curl -s -o $J/ci.html -b "$1" -c "$1" -w "%{http_code}" -X POST "$WEB/organizer/events/$2/check-in" --data-urlencode "code=$3");
      echo "$s $(sed -nE 's/.*data-checkin-result="[a-z_]+"[^>]*>([^<]*)<.*/\1/p' $J/ci.html | head -1)"; }
  # status e checkedIn de um ingresso pelo código
  tst() { psqlc "select status, checked_in_at is not null from tickets where code='$1'"; }
  login org.a@catraca.dev catraca123 $J/a; login org.b@catraca.dev catraca123 $J/b; login participante@catraca.dev catraca123 $J/p
  ```
  As três chamadas de `login` devem imprimir `302 …`.

## Itens

### C01 — Gates passam, com a disputa de check-in repetida
- **Tipo:** command
- **Passos:**
  ```bash
  ./scripts/gates.sh > $J/gates.log 2>&1; echo "exit=$?"
  grep -E "Test Files|Tests " $J/gates.log
  grep -oE "tests/checkin/[a-z-]+\.test\.ts" $J/gates.log | sort -u
  grep -oE "check-in race round [0-9]+/20: [0-9]+ admitted, [0-9]+ already_used" $J/gates.log | sort -u | wc -l
  grep -oE "check-in race round [0-9]+/20: [0-9]+ admitted, [0-9]+ already_used" $J/gates.log | grep -vc ": 1 admitted, 4 already_used"
  ```
- **Esperado:** `exit=0` sem falhas; pelo menos 2 arquivos em `tests/checkin/`; `20` rodadas registradas e `0` rodadas diferentes de `1 admitted, 4 already_used`.
- **Evidência:** resumo do Vitest, arquivos e contagens.

### C02 — Seção de check-in na página de gestão
- **Tipo:** ui
- **Passos:**
  ```bash
  E=$(pub $J/a "Seção $RUN")
  curl -s -b $J/a "$WEB/organizer/events/$E" > $J/m.html
  grep -oE "<h2>Check-in</h2>|Código do ingresso|>Validar<|action=\"/organizer/events/$E/check-in\"|name=\"code\"" $J/m.html | sort -u
  ```
- **Esperado:** as cinco marcas aparecem: `<h2>Check-in</h2>`, `Código do ingresso`, `>Validar<`, `action="/organizer/events/<E>/check-in"` e `name="code"`.
- **Evidência:** saída do `grep`.

### C03 — Código inexistente ou vazio (F05-AC01)
- **Tipo:** http
- **Passos:**
  ```bash
  E=$(pub $J/a "Inexistente $RUN")
  ci $J/a "$E" ZZZZZZZZ
  ci $J/a "$E" ""
  ```
- **Esperado:** `200 Ingresso inválido para este evento` nas duas linhas.
- **Evidência:** saídas acima.

### C04 — Pendente e recusado não entram (F05-AC04, XF08)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub $J/a "Não confirmado $RUN")
  CP=$(buy "$E" 4000000000000003); CR=$(buy "$E" 4000000000000002)
  sleep 5.5
  echo "$(tst $CP) $(tst $CR)"
  ci $J/a "$E" "$CP"
  ci $J/a "$E" "$CR"
  echo "$(tst $CP) $(tst $CR)"
  ```
- **Esperado:** antes: `pending|f declined|f`; os dois check-ins → `200 Ingresso não confirmado`; depois: `pending|f declined|f`.
- **Evidência:** saídas acima.

### C05 — Confirmado entra uma vez; código normalizado (F05-AC05, F05-AC06, XF08)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub $J/a "Admissão $RUN")
  C=$(buy "$E" 4000000000000001); sleep 5.5; tst $C
  L=$(echo "$C" | tr 'A-Z' 'a-z')
  ci $J/a "$E" "  $L  "; tst $C
  ci $J/a "$E" "$C"
  grep -c "Código do ingresso" $J/ci.html
  ```
- **Esperado:** `confirmed|f`; o código em minúsculas e com espaços → `200 Entrada liberada` e `confirmed|t`; o mesmo código de novo → `200 Ingresso já utilizado`; a página de resposta ainda mostra o formulário (`1`).
- **Evidência:** saídas acima.

### C06 — Código de outro evento é inválido (F05-AC02, XF09)
- **Tipo:** http + db
- **Passos:**
  ```bash
  EA=$(pub $J/a "Evento A $RUN"); EA2=$(pub $J/a "Outro A $RUN"); EB=$(pub $J/b "Evento B $RUN")
  CA2=$(buy "$EA2" 4000000000000001)
  read TB CB <<< "$(pbuy "$EB" 4000000000000001)"
  sleep 5.5; echo "$(tst $CA2) $(tst $CB)"
  ci $J/a "$EA" "$CA2"
  ci $J/a "$EA" "$CB"
  echo "$(tst $CA2) $(tst $CB)"
  ```
- **Esperado:** antes: `confirmed|f confirmed|f`; os dois check-ins no evento A → `200 Ingresso inválido para este evento`; depois: `confirmed|f confirmed|f`.
- **Evidência:** saídas acima.

### C07 — Evento cancelado vence ingresso não confirmado (F05-AC03, XF07)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub $J/a "Cancelado $RUN")
  CC=$(buy "$E" 4000000000000001); CP=$(buy "$E" 4000000000000003)
  sleep 5.5; echo "$(tst $CC) $(tst $CP)"
  act $J/a "$E" cancel
  psqlc "select status from events where id='$E'"
  curl -s -b $J/a "$WEB/organizer/events/$E" | grep -c "action=\"/organizer/events/$E/check-in\""
  ci $J/a "$E" "$CP"
  ci $J/a "$E" "$CC"
  ci $J/a "$E" ZZZZZZZZ
  tst $CC
  ```
- **Esperado:** antes: `confirmed|f pending|f`; cancelar → `302 http://localhost:<porta>/organizer/events/<E>`; banco `cancelled`; o formulário de check-in continua na página (`1`). O código pendente e o antes confirmado → `200 Evento cancelado`; o inexistente → `200 Ingresso inválido para este evento` (a regra 1 vem antes). O ingresso antes confirmado continua com `checkedIn` falso (`…|f`; o status pode ser `confirmed` ou, com o acerto da F06 integrado, `refunded`).
- **Evidência:** saídas acima.

### C08 — Só o dono faz check-in (F05-AC08, XF07)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub $J/a "Posse $RUN")
  C=$(buy "$E" 4000000000000001); sleep 5.5; tst $C
  curl -s -o $J/b404.html -b $J/b -w "%{http_code}\n" -X POST "$WEB/organizer/events/$E/check-in" --data-urlencode "code=$C"
  grep -o "Evento não encontrado" $J/b404.html; grep -c "$C\|Posse $RUN" $J/b404.html
  tst $C
  curl -s -o /dev/null -b $J/p -w "%{http_code}\n" -X POST "$WEB/organizer/events/$E/check-in" --data-urlencode "code=$C"
  curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events/$E/check-in" --data-urlencode "code=$C"
  tst $C
  ```
- **Esperado:** `confirmed|f`; organizador B → `404` com `Evento não encontrado` e nenhum dado do evento ou do código (`0`); `confirmed|f`; participante → `403`; visitante → `302 http://localhost:<porta>/login`; `confirmed|f`.
- **Evidência:** saídas acima.

### C09 — Ingresso da API entra e a API mostra o check-in (XF09)
- **Tipo:** http
- **Passos:**
  ```bash
  E=$(pub $J/a "API $RUN")
  read T C <<< "$(pbuy "$E" 4000000000000001)"; sleep 5.5
  curl -s -H "X-Api-Key: $KEY" "$WEB/api/partner/tickets/$T" | jq -c '{status, checkedIn}'
  ci $J/a "$E" "$C"
  curl -s -H "X-Api-Key: $KEY" "$WEB/api/partner/tickets/$T" | jq -c '{status, checkedIn}'
  ```
- **Esperado:** `{"status":"confirmed","checkedIn":false}`; `200 Entrada liberada`; `{"status":"confirmed","checkedIn":true}`.
- **Evidência:** saídas acima.

### C10 — Envios simultâneos admitem uma única vez (F05-AC07)
- **Tipo:** command + db
- **Passos:**
  ```bash
  E=$(pub $J/a "Disputa $RUN")
  CODES=$(for i in 1 2 3; do pbuy "$E" 4000000000000001 | cut -d' ' -f2; done); sleep 5.5
  for C in $CODES; do
    seq 5 | xargs -P 5 -I{} sh -c 'curl -s -b "$0" -X POST "$1" --data-urlencode "code=$2" | sed -nE "s/.*data-checkin-result=\"[a-z_]+\"[^>]*>([^<]*)<.*/\1/p"' \
      "$J/a" "$WEB/organizer/events/$E/check-in" "$C" | sort | uniq -c
    tst $C
  done
  ```
- **Esperado:** para cada um dos 3 códigos: `1 Entrada liberada` e `4 Ingresso já utilizado`, e banco `confirmed|t`.
- **Evidência:** saída das três rodadas.

## Mapeamento de Critérios

| Critério | Itens |
|---|---|
| F05-AC01 | C03 |
| F05-AC02 | C06 |
| F05-AC03 | C07 |
| F05-AC04 | C04 |
| F05-AC05 | C05 |
| F05-AC06 | C05 |
| F05-AC07 | C01, C10 |
| F05-AC08 | C08 |
| XF07 [F02→F05] | C07, C08 |
| XF08 [F03→F05] | C04, C05 |
| XF09 [F04→F05] | C06, C09 |

Item de suporte: C02 (seção na gestão, Experiência do PRD).

## Não pertencem a este contrato

| Critério | Contrato dono |
|---|---|
| XF16 [F05→F07] | F07 |
