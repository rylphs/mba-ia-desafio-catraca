# Contrato de Avaliação: F02. Gestão de Eventos e Vitrine

## Pré-requisitos de Ambiente

- Clone limpo do commit avaliado, com working tree limpo. Host com Docker (Compose v2), Git, Node.js, `curl` e `jq`.
- Subir: `./scripts/up.sh` (migrations e seed rodam automaticamente). Derrubar: `./scripts/down.sh` (`--volumes` apaga os dados). Gates: `./scripts/gates.sh`.
- Endereço: `WEB=http://localhost:3000`.
- Contas da seed (senha `catraca123`): `org.a@catraca.dev` (Organizador A), `org.b@catraca.dev` (Organizador B), `participante@catraca.dev` (Participante).
- Overrides de ambiente permitidos: nenhum.
- Cada item cria os próprios eventos, com nomes únicos (sufixo `$RUN`); nenhum item depende de dados de outro item, exceto das contas da seed e das funções abaixo.
- O item C10 prepara o estado com um `UPDATE` direto no banco (vagas ocupadas), porque a compra só existe na F03. É o único item que escreve no banco.
- Funções auxiliares (definir no shell, na raiz do clone, antes dos itens):
  ```bash
  export WEB=http://localhost:3000 RUN=$(date +%s) J=$(mktemp -d)
  login() { curl -s -o /dev/null -c "$3" -b "$3" -w "%{http_code} %{redirect_url}\n" \
      -X POST "$WEB/login" --data-urlencode "email=$1" --data-urlencode "password=$2"; }
  psqlc() { docker compose exec -T db psql -U catraca -d catraca -tAc "$1"; }
  # data/hora local (America/Sao_Paulo) daqui a $1 dias, às 21:00, no formato do datetime-local
  day() { node -e "const d=new Date(Date.now()+($1)*864e5);console.log(d.toLocaleString('sv-SE',{timeZone:'America/Sao_Paulo'}).slice(0,10)+'T21:00')"; }
  br() { echo "$1" | sed -E 's/^([0-9]{4})-([0-9]{2})-([0-9]{2})T(.*)$/\3\/\2\/\1 \4/'; }   # 2027-01-10T21:00 → 10/01/2027 21:00
  # cria evento: $1=jar $2=nome $3=startsAt $4=lotação $5=preço [$6=local] → imprime "status location"
  mk() { curl -s -o /dev/null -b "$1" -c "$1" -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events" \
      --data-urlencode "name=$2" --data-urlencode "startsAt=$3" --data-urlencode "venue=${6:-Bar do Zé}" \
      --data-urlencode "capacity=$4" --data-urlencode "price=$5"; }
  # edita evento: $1=jar $2=id $3=nome $4=startsAt $5=lotação $6=preço → imprime o status; corpo em $J/edit.html
  ed() { curl -s -o "$J/edit.html" -b "$1" -c "$1" -w "%{http_code}\n" -X POST "$WEB/organizer/events/$2/edit" \
      --data-urlencode "name=$3" --data-urlencode "startsAt=$4" --data-urlencode "venue=Bar do Zé" \
      --data-urlencode "capacity=$5" --data-urlencode "price=$6"; }
  act() { curl -s -o "$J/act.html" -b "$1" -c "$1" -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/organizer/events/$2/$3"; }  # $3=publish|cancel
  idof() { echo "${1##*/}"; }   # extrai o id do Location
  row() { psqlc "select name,starts_at,venue,capacity,price_cents,status,updated_at from events where id='$1'"; }
  login org.a@catraca.dev catraca123 $J/a; login org.b@catraca.dev catraca123 $J/b; login participante@catraca.dev catraca123 $J/p
  ```
  As três chamadas de `login` devem imprimir `302 …`.

## Itens

### C01 — Gates passam com testes da F02
- **Tipo:** command
- **Passos:**
  ```bash
  ./scripts/gates.sh > $J/gates.log 2>&1; echo "exit=$?"
  grep -E "Test Files|Tests " $J/gates.log
  grep -oE "tests/events/[a-z-]+\.test\.ts" $J/gates.log | sort -u
  ```
- **Esperado:** `exit=0`; nenhuma falha; pelo menos 5 arquivos distintos em `tests/events/`.
- **Evidência:** o resumo do Vitest e a lista de arquivos de teste da F02.

### C02 — Sessão da F01 nas rotas de organizador da F02 (XF01)
- **Tipo:** http
- **Passos:**
  ```bash
  curl -s -b $J/a -o /dev/null -w "%{http_code}\n" "$WEB/organizer/events"
  curl -s -b $J/a -o /dev/null -w "%{http_code}\n" "$WEB/organizer/events/new"
  R=$(mk $J/a "XF01 $RUN" "$(day 30)" 2 100,00); echo "$R"; ID=$(idof "$R")
  psqlc "select u.email from events e join users u on u.id=e.organizer_id where e.id='$ID'"
  for spec in "GET /organizer/events" "GET /organizer/events/new" "POST /organizer/events" \
              "GET /organizer/events/$ID" "POST /organizer/events/$ID/edit" \
              "POST /organizer/events/$ID/publish" "POST /organizer/events/$ID/cancel"; do
    set -- $spec
    v=$(curl -s -o /dev/null -X $1 -w "%{http_code} %{redirect_url}" "$WEB$2")
    p="$(curl -s -b $J/p -X $1 -o $J/p.html -w "%{http_code}" "$WEB$2") $(grep -c "Acesso restrito a organizadores" $J/p.html)"
    echo "$spec | visitante: $v | participante: $p"
  done
  row "$ID"
  ```
- **Esperado:** os dois GETs de A → `200`; criação → `302 http://localhost:3000/organizer/events/evt_…`; o dono gravado é `org.a@catraca.dev`. Em todas as 7 rotas: visitante → `302 http://localhost:3000/login`; participante → `403` seguido de `1` (a página contém `Acesso restrito a organizadores`). A linha do evento continua `draft`, com os dados da criação.
- **Evidência:** todas as saídas.

### C03 — Criação de rascunho (F02-AC01)
- **Tipo:** http
- **Passos:**
  ```bash
  N="Jazz no Porão $RUN"; D=$(day 30)
  R=$(mk $J/a "$N" "$D" 2 100,00); echo "$R"; ID=$(idof "$R")
  curl -s -b $J/a -c $J/a "$WEB/organizer/events/$ID" > $J/m.html
  grep -o "Evento criado como rascunho" $J/m.html; grep -c "Rascunho" $J/m.html
  psqlc "select status, price_cents, capacity, to_char(starts_at at time zone 'America/Sao_Paulo','YYYY-MM-DD\"T\"HH24:MI') from events where id='$ID'"
  echo "$D"
  curl -s -b $J/a "$WEB/organizer/events" > $J/l.html
  grep -c "$N" $J/l.html; grep -c "/organizer/events/$ID" $J/l.html; grep -c "Rascunho" $J/l.html
  ```
- **Esperado:** `302` para `/organizer/events/evt_…`; a página de gestão mostra `Evento criado como rascunho` e o status `Rascunho`; banco: `draft|10000|2|<igual a $D>`; a lista de A contém o nome, um link para `/organizer/events/$ID` e o rótulo `Rascunho`.
- **Evidência:** saídas acima.

### C04 — Data de início no passado (F02-AC02)
- **Tipo:** http
- **Passos:**
  ```bash
  N="Passado $RUN"
  curl -s -b $J/a -w "\n%{http_code}\n" -X POST "$WEB/organizer/events" --data-urlencode "name=$N" \
    --data-urlencode "startsAt=$(day -1)" --data-urlencode "venue=Bar" --data-urlencode "capacity=2" --data-urlencode "price=100" \
    | grep -oE "A data de início precisa estar no futuro|^[0-9]{3}$"
  psqlc "select count(*) from events where name='$N'"
  R=$(mk $J/a "Edita passado $RUN" "$(day 30)" 2 100,00); ID=$(idof "$R"); B=$(row "$ID")
  ed $J/a "$ID" "Edita passado $RUN" "$(day -1)" 2 100,00; grep -o "A data de início precisa estar no futuro" $J/edit.html
  [ "$B" = "$(row "$ID")" ] && echo inalterado
  ```
- **Esperado:** criação → mensagem `A data de início precisa estar no futuro` e `422`; contagem `0`; edição → `422` com a mesma mensagem; `inalterado`.
- **Evidência:** saídas acima.

### C05 — Validação de lotação e preço (F02-AC03)
- **Tipo:** http
- **Passos:**
  ```bash
  try() { curl -s -b $J/a -w "\n%{http_code}\n" -X POST "$WEB/organizer/events" --data-urlencode "name=$1" \
      --data-urlencode "startsAt=$(day 30)" --data-urlencode "venue=$2" --data-urlencode "capacity=$3" --data-urlencode "price=$4"; }
  try "Cap0 $RUN" Bar 0 100     | grep -oE "A lotação deve ser um número inteiro maior ou igual a 1|^[0-9]{3}$"
  try "Cap15 $RUN" Bar 1.5 100  | grep -oE "A lotação deve ser um número inteiro maior ou igual a 1|^[0-9]{3}$"
  try "Preco0 $RUN" Bar 2 0     | grep -oE "O preço deve ser maior que zero|^[0-9]{3}$"
  try "" Bar 2 100              | grep -oE "Campo obrigatório|^[0-9]{3}$"
  try "SemLocal $RUN" "" 2 100  | grep -oE "Campo obrigatório|^[0-9]{3}$"
  psqlc "select count(*) from events where name in ('Cap0 $RUN','Cap15 $RUN','Preco0 $RUN','SemLocal $RUN')"
  R=$(mk $J/a "Minimo $RUN" "$(day 30)" 1 0,01); echo "$R"; ID=$(idof "$R")
  psqlc "select capacity, price_cents from events where id='$ID'"
  ```
- **Esperado:** cada uma das cinco tentativas imprime a mensagem indicada e `422`; contagem `0`; lotação `1` com preço `0,01` → `302` e banco `1|1`.
- **Evidência:** saídas acima.

### C06 — Publicar leva à vitrine (F02-AC04)
- **Tipo:** http
- **Passos:**
  ```bash
  N="Vitrine $RUN"; D=$(day 30)
  R=$(mk $J/a "$N" "$D" 2 100,00 "Teatro Central $RUN"); ID=$(idof "$R")
  curl -s "$WEB/" | grep -c "$N"
  curl -s -o /dev/null -w "%{http_code}\n" "$WEB/events/$ID"
  act $J/a "$ID" publish
  curl -s -b $J/a -c $J/a "$WEB/organizer/events/$ID" | grep -oE "Evento publicado|Publicado" | sort -u
  curl -s "$WEB/" > $J/v.html
  grep -c "$N" $J/v.html; grep -c "$(br "$D")" $J/v.html; grep -c "Teatro Central $RUN" $J/v.html
  grep -c "R\\$ 100,00" $J/v.html; grep -c "href=\"/events/$ID\"" $J/v.html
  curl -s -w "\n%{http_code}\n" "$WEB/events/$ID" | grep -oE "$N|$(br "$D")|Teatro Central $RUN|R\\$ 100,00|^[0-9]{3}$" | sort -u
  ```
- **Esperado:** antes de publicar: vitrine `0`, página pública `404`. `publish` → `302 http://localhost:3000/organizer/events/$ID`; a gestão mostra `Evento publicado` e `Publicado`. Depois: a vitrine contém nome, data/hora `dd/mm/aaaa 21:00` (saída de `br`), local, `R$ 100,00` e o link `/events/$ID` (cada contagem ≥ 1); a página pública responde `200` com nome, data/hora, local e `R$ 100,00`.
- **Evidência:** saídas acima.

### C07 — Página de gestão por evento, ações conforme o status (F02-AC05)
- **Tipo:** http
- **Passos:**
  ```bash
  R1=$(mk $J/a "Gestao rascunho $RUN" "$(day 30)" 2 100); D1=$(idof "$R1")
  R2=$(mk $J/a "Gestao publicado $RUN" "$(day 31)" 2 100); D2=$(idof "$R2"); act $J/a "$D2" publish
  for id in $D1 $D2; do
    curl -s -b $J/a -o $J/g.html -w "$id %{http_code} " "$WEB/organizer/events/$id"
    for a in edit publish cancel; do printf "%s=%s " $a $(grep -c "action=\"/organizer/events/$id/$a\"" $J/g.html); done
    printf "confirm=%s\n" $(grep -c "Cancelar este evento? Esta ação é irreversível." $J/g.html)
  done
  ```
- **Esperado:** IDs diferentes, cada página `200`. Rascunho `$D1`: `edit=1 publish=1 cancel=0 confirm=0`. Publicado `$D2`: `edit=1 publish=0 cancel=1 confirm=1`.
- **Evidência:** as duas linhas.

### C08 — Reduzir e aumentar a lotação sem ingressos (F02-AC06)
- **Tipo:** http
- **Passos:**
  ```bash
  D=$(day 30); R=$(mk $J/a "Lotacao $RUN" "$D" 2 100,00); ID=$(idof "$R")
  ed $J/a "$ID" "Lotacao $RUN" "$D" 1 100,00; psqlc "select capacity from events where id='$ID'"
  ed $J/a "$ID" "Lotacao $RUN" "$D" 3 100,00; psqlc "select capacity from events where id='$ID'"
  curl -s -b $J/a -c $J/a "$WEB/organizer/events/$ID" | grep -oE "Evento atualizado|name=\"capacity\"[^>]*value=\"3\"|value=\"3\"[^>]*name=\"capacity\"" | sort -u
  ```
- **Esperado:** `302` e `1`; `302` e `3`; a gestão mostra `Evento atualizado` e o campo de lotação com o valor `3`.
- **Evidência:** saídas acima.

### C09 — Mudança de preço (F02-AC07)
- **Tipo:** http
- **Passos:**
  ```bash
  N="Preco $RUN"; D=$(day 30); R=$(mk $J/a "$N" "$D" 2 100,00); ID=$(idof "$R"); act $J/a "$ID" publish
  ed $J/a "$ID" "$N" "$D" 2 150,00
  psqlc "select price_cents from events where id='$ID'"
  curl -s "$WEB/" | grep -c "R\\$ 150,00"
  curl -s "$WEB/events/$ID" | grep -oE "R\\$ 1[05]0,00" | sort -u
  ```
- **Esperado:** `302`; `15000`; a vitrine contém `R$ 150,00` (contagem ≥ 1; nenhum outro evento deste roteiro tem esse preço); a página pública mostra só `R$ 150,00` (não `R$ 100,00`).
- **Evidência:** saídas acima.

### C10 — Lotação não fica abaixo das vagas ocupadas (R03, base do XF04)
- **Tipo:** http + db
- **Passos:**
  ```bash
  D=$(day 30); R=$(mk $J/a "Ocupadas $RUN" "$D" 2 100,00); ID=$(idof "$R"); act $J/a "$ID" publish
  psqlc "update events set occupied_seats=2 where id='$ID'"      # simula 2 ingressos (pendente + confirmado)
  ed $J/a "$ID" "Ocupadas $RUN" "$D" 1 100,00; grep -o "A lotação não pode ser menor que as vagas ocupadas (2)" $J/edit.html
  psqlc "select capacity, occupied_seats from events where id='$ID'"
  ed $J/a "$ID" "Ocupadas $RUN" "$D" 3 100,00; psqlc "select capacity, occupied_seats from events where id='$ID'"
  ```
- **Esperado:** `422` e a mensagem `A lotação não pode ser menor que as vagas ocupadas (2)`; banco `2|2`; aumentar para 3 → `302` e banco `3|2`.
- **Evidência:** saídas acima.

### C11 — Cancelamento torna o evento final (F02-AC08)
- **Tipo:** http + db
- **Passos:**
  ```bash
  N="Cancela $RUN"; D=$(day 30); R=$(mk $J/a "$N" "$D" 2 100,00); ID=$(idof "$R"); act $J/a "$ID" publish
  act $J/a "$ID" cancel
  curl -s -b $J/a -c $J/a "$WEB/organizer/events/$ID" > $J/c.html
  grep -oE "Evento cancelado — edição indisponível|Cancelado" $J/c.html | sort -u
  grep -cE "action=\"/organizer/events/$ID/(edit|publish|cancel)\"" $J/c.html
  psqlc "select status from events where id='$ID'"
  curl -s "$WEB/" | grep -c "$N"; curl -s -o /dev/null -w "%{http_code}\n" "$WEB/events/$ID"
  B=$(row "$ID")
  ed $J/a "$ID" "Outro nome $RUN" "$D" 5 200,00; grep -o "Evento cancelado não pode ser alterado" $J/edit.html
  act $J/a "$ID" publish; grep -o "Evento cancelado não pode ser alterado" $J/act.html
  act $J/a "$ID" cancel;  grep -o "Evento cancelado não pode ser alterado" $J/act.html
  [ "$B" = "$(row "$ID")" ] && echo inalterado
  R2=$(mk $J/a "Rascunho nao cancela $RUN" "$D" 2 100); D2=$(idof "$R2")
  curl -s -b $J/a "$WEB/organizer/events/$D2" | grep -c "action=\"/organizer/events/$D2/cancel\""
  act $J/a "$D2" cancel; grep -o "Só eventos publicados podem ser cancelados" $J/act.html
  psqlc "select status from events where id='$D2'"
  ```
- **Esperado:** cancelar → `302 http://localhost:3000/organizer/events/$ID`; a gestão mostra `Evento cancelado — edição indisponível` e `Cancelado`, com `0` formulários de ação; banco `cancelled`; vitrine `0`; página pública `404`. Edição, publicação e novo cancelamento → `409` com `Evento cancelado não pode ser alterado`; `inalterado`. Rascunho: `0` formulários de cancelamento; POST de cancelamento → `409` com `Só eventos publicados podem ser cancelados`; banco `draft`.
- **Evidência:** saídas acima.

### C12 — Eventos de outro organizador são invisíveis (F02-AC09)
- **Tipo:** http + db
- **Passos:**
  ```bash
  N="Privado A $RUN"; D=$(day 30)
  R=$(mk $J/a "$N" "$D" 4321 987,65 "Local secreto $RUN"); ID=$(idof "$R")
  curl -s -b $J/b "$WEB/organizer/events" | grep -c "$N"
  curl -s -b $J/b -o $J/x.html -w "%{http_code}\n" "$WEB/organizer/events/$ID"
  grep -o "Evento não encontrado" $J/x.html; grep -cE "$N|Local secreto|4321|987,65" $J/x.html
  B=$(row "$ID")
  ed $J/b "$ID" "Roubado $RUN" "$D" 1 1,00; grep -o "Evento não encontrado" $J/edit.html
  act $J/b "$ID" publish; act $J/b "$ID" cancel
  [ "$B" = "$(row "$ID")" ] && echo inalterado
  curl -s -b $J/a -o /dev/null -w "%{http_code}\n" "$WEB/organizer/events/evt_naoexiste00"
  ```
- **Esperado:** lista de B `0`; gestão de A acessada por B → `404`, `Evento não encontrado`, `0` ocorrências de nome, local, lotação ou preço; edição de B → `404` com `Evento não encontrado`; publicar e cancelar de B → `404` cada; `inalterado` (continua `draft`); id inexistente aberto por A → `404`.
- **Evidência:** saídas acima.

### C13 — Visitante e participante na gestão (F02-AC10)
- **Tipo:** http
- **Passos:**
  ```bash
  N="Restrito $RUN"; R=$(mk $J/a "$N" "$(day 30)" 2 100); ID=$(idof "$R")
  curl -s -o $J/v.html -w "%{http_code} %{redirect_url}\n" "$WEB/organizer/events/$ID"; grep -c "$N" $J/v.html
  curl -s -b $J/p -o $J/p.html -w "%{http_code}\n" "$WEB/organizer/events/$ID"
  grep -o "Acesso restrito a organizadores" $J/p.html; grep -c "$N" $J/p.html
  ```
- **Esperado:** visitante → `302 http://localhost:3000/login` e `0`; participante → `403`, `Acesso restrito a organizadores` e `0`.
- **Evidência:** saídas acima.

## Mapeamento de Critérios

| Critério | Itens |
|---|---|
| F02-AC01 | C03 |
| F02-AC02 | C04 |
| F02-AC03 | C05 |
| F02-AC04 | C06 |
| F02-AC05 | C07 |
| F02-AC06 | C08 (C10 cobre a regra R03 com vagas ocupadas) |
| F02-AC07 | C09 |
| F02-AC08 | C11 |
| F02-AC09 | C12 |
| F02-AC10 | C13 |
| XF01 [F01→F02] | C02 |

Itens de suporte: C01 (gates) e C10 (R03 com vagas ocupadas simuladas; a verificação com ingressos reais é o XF04, da F03).

## Não pertencem a este contrato

| Critério | Contrato dono |
|---|---|
| XF03 [F02→F03] | F03 |
| XF04 [F02→F03] | F03 |
| XF05 [F02→F04] | F04 |
| XF07 [F02→F05] | F05 |
| XF10 [F02→F06] | F06 |
| XF13 [F02→F07] | F07 |
