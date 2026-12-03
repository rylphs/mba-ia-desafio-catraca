# Contrato de Avaliação: F03. Compra de Ingressos e Gateway Simulado

## Pré-requisitos de Ambiente

- Clone limpo do commit avaliado, com working tree limpo. Host com Docker (Compose v2), Git, Node.js, `curl` e `jq`.
- Subir **com banco vazio**: `./scripts/down.sh --volumes && ./scripts/up.sh`. Derrubar no fim: `./scripts/down.sh --volumes`. Gates: `./scripts/gates.sh`.
- Endereço: `WEB=http://localhost:3000`. Contas da seed (senha `catraca123`): `org.a@catraca.dev` (Organizador A) e `participante@catraca.dev` (Participante).
- **Modo padrão:** o gateway roda com os atrasos reais (2–5 s e 30–40 s) e nenhuma variável de ambiente é alterada. Os itens esperam o tempo real com `sleep`, com folga de 0,5 s acima das faixas para o intervalo do worker.
- Cada item cria os próprios eventos e compras, com nomes únicos (sufixo `$RUN`). Duas preparações escrevem direto no banco porque a ação ainda não existe no produto: em C10, um ingresso pendente vira `cancelled` (simula a F06); em C07, uma tentativa de inserir código duplicado deve falhar.
- Cartões: `4000000000000001` (aprova, 2–5 s), `4000000000000002` (recusa, 2–5 s), `4000000000000003` (aprova, 30–40 s), `4000000000000004` (recusa, 30–40 s), `4000000000000005` (outro final: recusa, 2–5 s).
- Funções auxiliares (definir no shell, na raiz do clone, depois da subida):
  ```bash
  export WEB=http://localhost:3000 RUN=$(date +%s) J=$(mktemp -d)
  login() { curl -s -o /dev/null -c "$3" -b "$3" -w "%{http_code} %{redirect_url}\n" \
      -X POST "$WEB/login" --data-urlencode "email=$1" --data-urlencode "password=$2"; }
  signup() { curl -s -o /dev/null -c "$2" -b "$2" -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/signup" \
      --data-urlencode "name=Comprador $RUN" --data-urlencode "email=$1" --data-urlencode "password=segredo123"; }
  psqlc() { docker compose exec -T db psql -U catraca -d catraca -tAc "$1"; }
  day() { node -e "const d=new Date(Date.now()+($1)*864e5);console.log(d.toLocaleString('sv-SE',{timeZone:'America/Sao_Paulo'}).slice(0,10)+'T21:00')"; }
  br() { echo "$1" | sed -E 's/^([0-9]{4})-([0-9]{2})-([0-9]{2})T(.*)$/\3\/\2\/\1 \4/'; }
  idof() { echo "${1##*/}"; }
  mk() { curl -s -o /dev/null -b "$1" -c "$1" -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events" \
      --data-urlencode "name=$2" --data-urlencode "startsAt=$3" --data-urlencode "venue=Bar do Zé" \
      --data-urlencode "capacity=$4" --data-urlencode "price=$5"; }
  act() { curl -s -o "$J/act.html" -b "$1" -c "$1" -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events/$2/$3"; }
  ed() { curl -s -o "$J/edit.html" -b "$1" -c "$1" -w "%{http_code}\n" -X POST "$WEB/organizer/events/$2/edit" \
      --data-urlencode "name=$3" --data-urlencode "startsAt=$4" --data-urlencode "venue=Bar do Zé" \
      --data-urlencode "capacity=$5" --data-urlencode "price=$6"; }
  # cria e publica um evento do organizador A: $1=nome $2=startsAt $3=lotação $4=preço → imprime o id
  pub() { local id; id=$(idof "$(mk $J/a "$1" "$2" "$3" "$4")"); act $J/a "$id" publish >/dev/null; echo "$id"; }
  # compra na vitrine: $1=jar $2=evento $3=cartão → "status location tempo_total"; corpo em $J/buy.html
  buy() { curl -s -o "$J/buy.html" -b "$1" -c "$1" -w "%{http_code} %{redirect_url} %{time_total}\n" \
      -X POST "$WEB/events/$2/purchase" --data-urlencode "cardNumber=$3"; }
  # estado da área de compra da página pública
  seats() { curl -s "$WEB/events/$1" | grep -oE "Vagas disponíveis: [0-9]+|Ingressos esgotados|action=\"/events/$1/purchase\"" | sort -u | tr '\n' ' '; echo; }
  tk() { psqlc "select status from tickets where event_id='$1' order by created_at" | tr '\n' ' '; echo; }
  # texto de uma linha de "Meus ingressos": $1=arquivo html $2=código
  rowof() { node -e 'const [f,c]=process.argv.slice(1);const h=require("fs").readFileSync(f,"utf8");const m=h.match(new RegExp("<tr[^>]*data-code=\""+c+"\"[\\s\\S]*?</tr>"));console.log(m?m[0].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim():"NO ROW")' "$1" "$2"; }
  login org.a@catraca.dev catraca123 $J/a; login participante@catraca.dev catraca123 $J/p
  ```
  As duas chamadas de `login` devem imprimir `302 …`.

## Itens

### C01 — Gates passam, com rajada de concorrência e gateway escalado
- **Tipo:** command
- **Passos:**
  ```bash
  ./scripts/gates.sh > $J/gates.log 2>&1; echo "exit=$?"
  grep -E "Test Files|Tests " $J/gates.log
  grep -oE "tests/tickets/[a-z-]+\.test\.ts" $J/gates.log | sort -u
  grep -oE "R07 burst round [0-9]+/20: [0-9]+ ok, [0-9]+ sold_out" $J/gates.log | sort -u | wc -l
  grep -oE "R07 burst round [0-9]+/20: [0-9]+ ok, [0-9]+ sold_out" $J/gates.log | grep -vc ": 5 ok, 25 sold_out"
  ```
- **Esperado:** `exit=0` sem falhas; pelo menos 6 arquivos em `tests/tickets/`; `20` linhas distintas de rodada (1/20 a 20/20); `0` rodadas diferentes de `5 ok, 25 sold_out`.
- **Evidência:** resumo do Vitest, a lista de arquivos e as 20 linhas `R07 burst`.

### C02 — Compra aprovada por conta criada no cadastro (F03-AC01, XF02)
- **Tipo:** http + db
- **Passos:**
  ```bash
  N="Show $RUN"; D=$(day 30); E=$(pub "$N" "$D" 5 100,00)
  signup "novo$RUN@example.com" $J/n
  buy $J/n "$E" 4000000000000001
  curl -s -b $J/n -c $J/n "$WEB/my-tickets" > $J/my1.html
  grep -o "Compra recebida! Aguardando confirmação do pagamento." $J/my1.html
  C=$(psqlc "select code from tickets where event_id='$E'"); echo "$C" | grep -cE '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$'
  rowof $J/my1.html "$C"
  sleep 5.5
  curl -s -b $J/n "$WEB/my-tickets" > $J/my2.html; rowof $J/my2.html "$C"
  curl -s -b $J/p "$WEB/my-tickets" | grep -c "$C"
  ```
- **Esperado:** cadastro → `302 http://localhost:3000/`. Compra → `302 http://localhost:3000/my-tickets` com tempo < 1. A página mostra `Compra recebida! Aguardando confirmação do pagamento.`. O código casa com o padrão (`1`). A primeira linha é `<N> <dd/mm/aaaa 21:00> pendente <código> R$ 100,00 não`. Depois de 5,5 s, a mesma linha mostra `confirmado`. O participante da seed não vê o código (`0`).
- **Evidência:** saídas acima.

### C03 — Recusa libera a vaga (F03-AC02)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "Recusa $RUN" "$(day 30)" 3 100,00)
  seats "$E"; buy $J/p "$E" 4000000000000002; seats "$E"; tk "$E"
  sleep 5.5
  tk "$E"; seats "$E"
  psqlc "select round(extract(epoch from (p.processed_at - t.created_at))::numeric,2), p.result from payment_attempts p join tickets t on t.id=p.ticket_id where t.event_id='$E'"
  ```
- **Esperado:** antes: `Vagas disponíveis: 3` e o formulário; compra → `302 …/my-tickets`; logo depois: `Vagas disponíveis: 2` e `pending`; depois de 5,5 s: `declined` e `Vagas disponíveis: 3` com o formulário; tempo até a resolução entre `2.00` e `5.50`, resultado `applied`.
- **Evidência:** saídas acima.

### C04 — Gateway lento: esgotado enquanto pendente, vaga volta na recusa, resposta rápida (F03-AC03, F03-AC08, F03-AC09)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E1=$(pub "Lento aprova $RUN" "$(day 30)" 1 100,00); E2=$(pub "Lento recusa $RUN" "$(day 30)" 1 100,00)
  buy $J/p "$E1" 4000000000000003; buy $J/p "$E2" 4000000000000004
  tk "$E1"; tk "$E2"; seats "$E1"; seats "$E2"
  sleep 28
  tk "$E1"; tk "$E2"; seats "$E1"; seats "$E2"
  sleep 13
  tk "$E1"; tk "$E2"; seats "$E1"; seats "$E2"
  psqlc "select t.event_id='$E1', round(extract(epoch from (p.processed_at - t.created_at))::numeric,2) from payment_attempts p join tickets t on t.id=p.ticket_id where t.event_id in ('$E1','$E2')"
  ```
- **Esperado:** as duas compras → `302 http://localhost:3000/my-tickets` com tempo total < `1` (F03-AC08). Logo depois e aos 28 s: os dois `pending`, e as duas páginas com `Ingressos esgotados Vagas disponíveis: 0`, sem formulário. Aos ~41 s: E1 `confirmed`, página ainda esgotada; E2 `declined`, página com `Vagas disponíveis: 1` e o formulário de volta. Os dois tempos de resolução ficam entre `30.00` e `40.50`.
- **Evidência:** saídas acima, com os horários.

### C05 — Cartão inválido não cria ingresso (F03-AC04)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "Cartao $RUN" "$(day 30)" 2 100,00)
  B=$(psqlc "select count(*) from tickets t join users u on u.id=t.buyer_user_id where u.email='participante@catraca.dev'")
  buy $J/p "$E" 123; grep -o "Número do cartão inválido" $J/buy.html
  buy $J/p "$E" 40000000000000011; grep -o "Número do cartão inválido" $J/buy.html
  A=$(psqlc "select count(*) from tickets t join users u on u.id=t.buyer_user_id where u.email='participante@catraca.dev'")
  echo "$B $A"; tk "$E"; seats "$E"
  ```
- **Esperado:** cada compra → `422` com `Número do cartão inválido`; contagens antes e depois iguais; nenhum ingresso no evento (linha vazia); `Vagas disponíveis: 2` com o formulário.
- **Evidência:** saídas acima.

### C06 — Esgotado na página e no POST (F03-AC05)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "Esgota $RUN" "$(day 30)" 1 100,00)
  buy $J/p "$E" 4000000000000001; sleep 5.5; tk "$E"
  seats "$E"
  signup "outro$RUN@example.com" $J/o
  buy $J/o "$E" 4000000000000001; grep -o "Ingressos esgotados" $J/buy.html | sort -u
  tk "$E"; psqlc "select occupied_seats from events where id='$E'"
  ```
- **Esperado:** `confirmed`; a página mostra `Ingressos esgotados Vagas disponíveis: 0` sem formulário; o POST de outro participante → `409` com `Ingressos esgotados`; continua um único ingresso `confirmed`; vagas ocupadas `1`.
- **Evidência:** saídas acima.

### C07 — Códigos únicos e no alfabeto, com restrição no banco (F03-AC07)
- **Tipo:** db
- **Passos:**
  ```bash
  E=$(pub "Codigos $RUN" "$(day 30)" 10 100,00)
  for i in 1 2 3 4 5; do buy $J/p "$E" 4000000000000001 >/dev/null; done
  psqlc "select conname, contype from pg_constraint where conname in ('tickets_code_key','tickets_code_check') order by 1"
  psqlc "select count(*), count(distinct code), count(*) filter (where code !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$') from tickets"
  psqlc "insert into tickets (id, code, event_id, buyer_email, channel, price_paid_cents) select 'tkt_duplicado01', code, event_id, 'dup@example.com', 'partner', 100 from tickets limit 1" 2>&1 | grep -o 'tickets_code_key'
  ```
- **Esperado:** `tickets_code_check|c` e `tickets_code_key|u`; `total|total|0` (total ≥ 5 e igual à contagem distinta); a inserção duplicada falha citando `tickets_code_key`.
- **Evidência:** saídas acima.

### C08 — Faixa rápida do gateway em modo padrão (F03-AC09)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "Faixas $RUN" "$(day 30)" 10 100,00)
  for c in 4000000000000001 4000000000000002 4000000000000005; do buy $J/p "$E" $c; done
  sleep 5.5
  psqlc "select p.card_last4, t.status, round(extract(epoch from (p.due_at - t.created_at))::numeric,2), round(extract(epoch from (p.processed_at - p.due_at))::numeric,2) from payment_attempts p join tickets t on t.id=p.ticket_id where t.event_id='$E' order by p.card_last4"
  psqlc "select count(*) from payment_attempts p join tickets t on t.id=p.ticket_id where t.event_id='$E' and length(p.card_last4)=4" ; psqlc "select column_name from information_schema.columns where table_name='payment_attempts' and column_name ilike '%card%'"
  ```
- **Esperado:** `0001|confirmed`, `0002|declined`, `0005|declined`; atraso agendado entre `2.00` e `5.00` em cada um; atraso de aplicação (processed − due) entre `0.00` e `0.50`. Só os 4 últimos dígitos ficam gravados: `3` linhas, e a única coluna de cartão é `card_last4`. A faixa lenta é verificada no C04.
- **Evidência:** saídas acima.

### C09 — Valor pago mantém o preço do momento da compra (F03-AC10, XF03)
- **Tipo:** http + db
- **Passos:**
  ```bash
  N="Preco $RUN"; D=$(day 30); E=$(pub "$N" "$D" 5 100,00)
  buy $J/p "$E" 4000000000000001; C1=$(psqlc "select code from tickets where event_id='$E'")
  ed $J/a "$E" "$N" "$D" 5 150,00
  buy $J/p "$E" 4000000000000001; C2=$(psqlc "select code from tickets where event_id='$E' and code<>'$C1'")
  psqlc "select price_paid_cents from tickets where event_id='$E' order by created_at" | tr '\n' ' '; echo
  sleep 5.5; curl -s -b $J/p "$WEB/my-tickets" > $J/my.html
  rowof $J/my.html "$C1"; rowof $J/my.html "$C2"
  ```
- **Esperado:** edição → `302`; banco `10000 15000`; linha do primeiro ingresso com `R$ 100,00`, do segundo com `R$ 150,00`, as duas `confirmado`.
- **Evidência:** saídas acima.

### C10 — Resposta para ingresso que não está mais pendente é ignorada (F03-AC11)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "Ignora $RUN" "$(day 30)" 2 100,00)
  buy $J/p "$E" 4000000000000003
  T=$(psqlc "select id from tickets where event_id='$E'")
  psqlc "update tickets set status='cancelled' where id='$T'"          # simula o acerto da F06
  O=$(psqlc "select occupied_seats from events where id='$E'"); echo "ocupadas=$O"
  sleep 41
  psqlc "select t.status, p.result, p.processed_at is not null from tickets t join payment_attempts p on p.ticket_id=t.id where t.id='$T'"
  psqlc "select occupied_seats from events where id='$E'"
  ```
- **Esperado:** depois de 41 s: `cancelled|ignored|t` (a aprovação foi processada e não mudou nada); vagas ocupadas iguais ao valor impresso antes (`1`).
- **Evidência:** saídas acima.

### C11 — Só participantes compram (F03-AC12)
- **Tipo:** http + db
- **Passos:**
  ```bash
  E=$(pub "Quem compra $RUN" "$(day 30)" 2 100,00)
  curl -s "$WEB/events/$E" | grep -oE "Comprar ingresso|name=\"cardNumber\"" | sort -u
  curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/events/$E/purchase" --data-urlencode "cardNumber=4000000000000001"
  buy $J/a "$E" 4000000000000001; grep -o "Apenas participantes podem comprar ingressos" $J/buy.html | sort -u
  tk "$E"
  ```
- **Esperado:** o visitante vê o botão `Comprar ingresso` e o campo `cardNumber`; o POST do visitante → `302 http://localhost:3000/login`; o do organizador A → `403` com `Apenas participantes podem comprar ingressos`; nenhum ingresso (linha vazia).
- **Evidência:** saídas acima.

### C12 — "Meus ingressos": só os próprios, mais recente primeiro, colunas completas (F03-AC13, XF02)
- **Tipo:** http
- **Passos:**
  ```bash
  signup "lista$RUN@example.com" $J/l
  D1=$(day 30); D2=$(day 31)
  E1=$(pub "Primeiro $RUN" "$D1" 5 100,00); E2=$(pub "Segundo $RUN" "$D2" 5 80,00)
  buy $J/l "$E1" 4000000000000001; sleep 1; buy $J/l "$E2" 4000000000000002
  C1=$(psqlc "select code from tickets where event_id='$E1'"); C2=$(psqlc "select code from tickets where event_id='$E2'")
  sleep 5.5; curl -s -b $J/l "$WEB/my-tickets" > $J/l.html
  for h in Evento Data Status Código "Valor pago" Check-in; do printf "%s=%s " "$h" $(grep -c "<th[^>]*>$h</th>" $J/l.html); done; echo
  grep -o "data-code=\"[A-Z0-9]*\"" $J/l.html | tr '\n' ' '; echo; echo "esperado: $C2 depois $C1"
  rowof $J/l.html "$C2"; rowof $J/l.html "$C1"
  curl -s -b $J/p "$WEB/my-tickets" | grep -cE "$C1|$C2"
  curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" "$WEB/my-tickets"
  ```
- **Esperado:**
  - Cada cabeçalho aparece uma vez (`=1`).
  - A página tem exatamente dois `data-code`, na ordem `$C2`, depois `$C1`.
  - Linha de `$C2`: `Segundo $RUN <br D2> recusado <C2> R$ 80,00 não`.
  - Linha de `$C1`: `Primeiro $RUN <br D1> confirmado <C1> R$ 100,00 não`.
  - O participante da seed não vê nenhum dos dois (`0`).
  - O visitante é redirecionado: `302 http://localhost:3000/login`.
- **Evidência:** saídas acima.

### C13 — Rascunho e cancelado não vendem (XF03)
- **Tipo:** http + db
- **Passos:**
  ```bash
  R=$(mk $J/a "Rascunho $RUN" "$(day 30)" 2 100,00); ED=$(idof "$R")
  EC=$(pub "Cancelado $RUN" "$(day 30)" 2 100,00); act $J/a "$EC" cancel
  for E in $ED $EC; do
    curl -s -o /dev/null -w "GET %{http_code}\n" "$WEB/events/$E"
    for i in 1 2; do buy $J/p "$E" 4000000000000001; grep -o "Evento não disponível" $J/buy.html | sort -u; done
  done
  psqlc "select count(*) from tickets where event_id in ('$ED','$EC')"
  ```
- **Esperado:** para os dois eventos: `GET 404`, e cada POST → `404` com `Evento não disponível`; contagem `0`.
- **Evidência:** saídas acima.

### C14 — Validação de lotação usa as vagas ocupadas pelas compras (XF04)
- **Tipo:** http + db
- **Passos:**
  ```bash
  N="Ocupadas $RUN"; D=$(day 30); E=$(pub "$N" "$D" 2 100,00)
  buy $J/p "$E" 4000000000000001; buy $J/p "$E" 4000000000000003
  sleep 5.5; tk "$E"
  ed $J/a "$E" "$N" "$D" 1 100,00; grep -o "A lotação não pode ser menor que as vagas ocupadas (2)" $J/edit.html
  psqlc "select capacity from events where id='$E'"
  ed $J/a "$E" "$N" "$D" 3 100,00; seats "$E"
  ```
- **Esperado:** `confirmed pending`; reduzir para 1 → `422` com `A lotação não pode ser menor que as vagas ocupadas (2)` e lotação `2`; aumentar para 3 → `302` e a página com `Vagas disponíveis: 1` e o formulário.
- **Evidência:** saídas acima.

### C15 — Respostas sobrevivem ao reinício da aplicação (robustez, Tratamento de Erros do PRD)
- **Tipo:** command + db
- **Passos:**
  ```bash
  E=$(pub "Reinicio $RUN" "$(day 30)" 2 100,00)
  buy $J/p "$E" 4000000000000001; docker compose stop app >/dev/null 2>&1
  sleep 8; docker compose start app >/dev/null 2>&1
  for i in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' $WEB/health)" = 200 ] && break; sleep 1; done
  sleep 1; tk "$E"
  psqlc "select round(extract(epoch from (p.processed_at - p.due_at))::numeric,1) > 2 from payment_attempts p join tickets t on t.id=p.ticket_id where t.event_id='$E'"
  ```
- **Esperado:** depois da volta: `confirmed`, e `t` (a resposta foi aplicada depois de vencer, com a aplicação parada, assim que ela voltou).
- **Evidência:** saídas acima.

### C16 — Atrasos encurtados recusados fora de testes; sem chave de pagamento
- **Tipo:** command
- **Passos:**
  ```bash
  docker compose run --rm --no-deps -e GATEWAY_DELAY_SCALE=0.1 app node dist/server.js > $J/scale.log 2>&1; echo "exit=$?"
  grep -o "GATEWAY_DELAY_SCALE < 1 só é permitido com NODE_ENV=test" $J/scale.log | sort -u
  docker compose exec -T app printenv GATEWAY_DELAY_SCALE; echo "printenv=$?"
  docker compose config | grep -ciE "stripe|pagar|payment_key|gateway_key|api_secret"
  ```
- **Esperado:** `exit` diferente de 0 e a mensagem `GATEWAY_DELAY_SCALE < 1 só é permitido com NODE_ENV=test`; no ambiente no ar a variável não está definida (`printenv=1`, ou seja, padrão `1`); `0` ocorrências de chave de pagamento.
- **Evidência:** saídas acima.

## Mapeamento de Critérios

| Critério | Itens |
|---|---|
| F03-AC01 | C02 |
| F03-AC02 | C03 |
| F03-AC03 | C04 |
| F03-AC04 | C05 |
| F03-AC05 | C06 |
| F03-AC06 | C01 |
| F03-AC07 | C07, C02 |
| F03-AC08 | C04 |
| F03-AC09 | C01, C04, C08 |
| F03-AC10 | C09 |
| F03-AC11 | C10 (e o teste automatizado listado no C01) |
| F03-AC12 | C11 |
| F03-AC13 | C12 |
| XF02 [F01→F03] | C02, C12 |
| XF03 [F02→F03] | C09, C13 |
| XF04 [F02→F03] | C14 |

Itens de suporte: C15 (reinício) e C16 (escala de atrasos e ausência de chave de pagamento).

## Não pertencem a este contrato

| Critério | Contrato dono |
|---|---|
| XF06 [F03→F04] | F04 |
| XF08 [F03→F05] | F05 |
| XF11 [F03→F06] | F06 |
| XF14 [F03→F07] | F07 |
