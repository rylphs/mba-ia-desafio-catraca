# Contrato de Avaliação: F01. Fundação, Harness e Contas

## Pré-requisitos de Ambiente

- Clone limpo do commit avaliado, com working tree limpo. Host com Docker (Compose v2), Git, Node.js, `curl` e `jq`.
- Subir: `./scripts/up.sh` (a seed roda automaticamente). Derrubar: `./scripts/down.sh` (com `--volumes` remove também os dados). Gates: `./scripts/gates.sh`.
- Endereços: `WEB=http://localhost:3000`, `API=http://localhost:3000`.
- Contas da seed (senha `catraca123` em todas): `org.a@catraca.dev` (Organizador A), `org.b@catraca.dev` (Organizador B), `participante@catraca.dev` (Participante).
- Chave de parceiro documentada: `catraca-partner-key` (só a documentação dela é verificada nesta feature).
- Overrides de ambiente permitidos: nenhum, exceto no item C13 (`COMPOSE_PROJECT_NAME`/`WEB_PORT`).
- Funções auxiliares usadas nos passos (definir no shell antes dos itens):
  ```bash
  export WEB=http://localhost:3000
  login() { # $1=email $2=senha $3=cookiejar → imprime status e Location
    curl -s -o /dev/null -c "$3" -b "$3" -w "%{http_code} %{redirect_url}\n" \
      -X POST "$WEB/login" --data-urlencode "email=$1" --data-urlencode "password=$2"; }
  psqlc() { docker compose exec -T db psql -U catraca -d catraca -tAc "$1"; }
  ```

## Itens

### C01 — Subida a partir de clone limpo
- **Tipo:** command
- **Passos:**
  ```bash
  rm -rf /tmp/catraca-eval && git clone <url-do-repo> /tmp/catraca-eval && cd /tmp/catraca-eval
  git checkout <commit-avaliado>
  ./scripts/up.sh; echo "exit=$?"
  curl -s -o /dev/null -w "%{http_code}\n" "$WEB/health"
  curl -s "$WEB/health"
  curl -s -o /dev/null -w "%{http_code}\n" "$WEB/"
  ```
- **Esperado:** `exit=0` sem nenhum outro comando antes; `/health` → `200` com corpo `{"status":"ok"}`; `/` → `200`.
- **Evidência:** saída completa do `up.sh` (últimas 30 linhas), os status e o corpo de `/health`.

### C02 — Contas da seed entram
- **Tipo:** http
- **Passos:**
  ```bash
  login org.a@catraca.dev catraca123 /tmp/ja.txt
  login org.b@catraca.dev catraca123 /tmp/jb.txt
  login participante@catraca.dev catraca123 /tmp/jp.txt
  curl -s -b /tmp/ja.txt -o /dev/null -w "%{http_code}\n" "$WEB/organizer/events"
  curl -s -b /tmp/jp.txt -o /dev/null -w "%{http_code}\n" "$WEB/my-tickets"
  ```
- **Esperado:** org A e org B → `302 http://localhost:3000/organizer/events`; participante → `302 http://localhost:3000/`; org A em `/organizer/events` → `200`; participante em `/my-tickets` → `200`.
- **Evidência:** as cinco linhas de saída.

### C03 — Derrubar encerra tudo
- **Tipo:** command
- **Passos:**
  ```bash
  ./scripts/down.sh; echo "exit=$?"
  docker ps --filter "label=com.docker.compose.project=catraca" --format '{{.Names}}' | wc -l
  docker ps --filter "label=com.docker.compose.project=catraca-gates" --format '{{.Names}}' | wc -l
  curl -s -o /dev/null -w "%{http_code}\n" "$WEB/"; echo "curl_exit=$?"
  ```
- **Esperado:** `exit=0`; as duas contagens dão `0`; o curl falha ao conectar (`000` e `curl_exit=7`).
- **Evidência:** saída dos comandos e `docker ps` completo.

### C04 — Subir de novo, seed idempotente
- **Tipo:** command
- **Passos:**
  ```bash
  ./scripts/up.sh; echo "exit=$?"
  docker compose logs app | grep -c "seed: 3 accounts upserted"
  psqlc "select email, count(*) from users where email in ('org.a@catraca.dev','org.b@catraca.dev','participante@catraca.dev') group by email order by email"
  login org.a@catraca.dev catraca123 /tmp/ja2.txt
  login participante@catraca.dev catraca123 /tmp/jp2.txt
  ```
- **Esperado:** `exit=0`; o log da seed aparece (≥ 1); três linhas, cada uma com contagem `1`; os logins dão `302 …/organizer/events` e `302 …/`.
- **Evidência:** saída de cada comando.

### C05 — Gates passam e rodam testes automatizados
- **Tipo:** test
- **Passos:**
  ```bash
  ./scripts/gates.sh 2>&1 | tee /tmp/gates.log; echo "exit=${PIPESTATUS[0]}"
  grep -E "eslint|tsc|Test Files|Tests" /tmp/gates.log
  ```
- **Esperado:** `exit=0`; o log mostra a execução de lint, typecheck e Vitest, com `Test Files` e `Tests` todos passando e pelo menos os arquivos `tests/auth/signup.test.ts`, `tests/auth/login.test.ts`, `tests/auth/guards.test.ts` e `tests/seed/seed.test.ts`; nenhum container `catraca-gates` sobra depois (`docker ps --filter label=com.docker.compose.project=catraca-gates -q | wc -l` → `0`).
- **Evidência:** trecho do log com o resumo do Vitest e a contagem de containers.

### C06 — Gates falham com teste quebrado
- **Tipo:** test
- **Passos:**
  ```bash
  printf "import { test, expect } from 'vitest';\ntest('falha proposital', () => expect(1).toBe(2));\n" > tests/zz-falha.test.ts
  ./scripts/gates.sh > /tmp/gates-fail.log 2>&1; echo "exit=$?"
  rm tests/zz-falha.test.ts && git status --porcelain
  ```
- **Esperado:** `exit` diferente de `0`; o log cita `falha proposital`; depois da remoção, `git status --porcelain` volta vazio.
- **Evidência:** exit code e a linha do log com a falha.

### C07 — Sem chave de pagamento
- **Tipo:** command
- **Passos:**
  ```bash
  docker compose config | grep -iE "payment|stripe|gateway_key|api_secret|card" ; echo "matches=$?"
  grep -rniE "PAYMENT_|STRIPE|GATEWAY_(KEY|SECRET)" docker-compose.yml src/config.ts scripts/ ; echo "matches=$?"
  ls -a | grep -E "^\.env" ; echo "envfiles=$?"
  ```
- **Esperado:** os dois `grep` não encontram nada (`matches=1`); não existe arquivo `.env` obrigatório (`envfiles=1`); o produto subiu no C01/C04 sem nenhum segredo fornecido.
- **Evidência:** saída dos três comandos.

### C08 — Cadastro de participante
- **Tipo:** http
- **Passos:**
  ```bash
  E="novo$(date +%s)@example.com"
  curl -s -c /tmp/jn.txt -b /tmp/jn.txt -o /dev/null -w "%{http_code} %{redirect_url}\n" \
    -X POST "$WEB/signup" --data-urlencode "name=Novo Participante" --data-urlencode "email=$E" --data-urlencode "password=segredo123"
  curl -s -b /tmp/jn.txt -c /tmp/jn.txt "$WEB/" | grep -o "Conta criada com sucesso"
  curl -s -b /tmp/jn.txt -o /dev/null -w "%{http_code}\n" "$WEB/my-tickets"
  psqlc "select role, left(password_hash,2) from users where email='$E'"
  ```
- **Esperado:** `302 http://localhost:3000/`; a página seguinte contém `Conta criada com sucesso`; `/my-tickets` → `200` (logado); a linha no banco é `participant|$2`.
- **Evidência:** saída de cada comando.

### C09 — Erros de cadastro
- **Tipo:** http
- **Passos:**
  ```bash
  s() { curl -s -X POST "$WEB/signup" --data-urlencode "name=$1" --data-urlencode "email=$2" --data-urlencode "password=$3"; }
  s "Outro" "PARTICIPANTE@catraca.dev" "segredo123" | grep -o "E-mail já cadastrado"
  s "Outro" "ana@" "segredo123" | grep -o "E-mail inválido"
  s "Outro" "curta@example.com" "1234567" | grep -o "A senha deve ter pelo menos 8 caracteres"
  s "" "semnome@example.com" "segredo123" | grep -o "Informe seu nome"
  psqlc "select count(*) from users where email in ('ana@','curta@example.com','semnome@example.com')"
  ```
- **Esperado:** cada `grep` imprime exatamente a mensagem; a contagem final é `0` (nenhuma conta criada nos erros). O e-mail duplicado em maiúsculas também é recusado.
- **Evidência:** as quatro mensagens e a contagem.

### C10 — Login inválido e logout
- **Tipo:** http
- **Passos:**
  ```bash
  curl -s -X POST "$WEB/login" --data-urlencode "email=org.a@catraca.dev" --data-urlencode "password=errada123" | grep -o "E-mail ou senha inválidos"
  curl -s -X POST "$WEB/login" --data-urlencode "email=ninguem@example.com" --data-urlencode "password=errada123" | grep -o "E-mail ou senha inválidos"
  login participante@catraca.dev catraca123 /tmp/jl.txt
  curl -s -b /tmp/jl.txt -c /tmp/jl.txt -o /dev/null -w "%{http_code} %{redirect_url}\n" -X POST "$WEB/logout"
  curl -s -b /tmp/jl.txt -o /dev/null -w "%{http_code} %{redirect_url}\n" "$WEB/my-tickets"
  ```
- **Esperado:** as duas tentativas mostram `E-mail ou senha inválidos`; o logout → `302 http://localhost:3000/`; depois, `/my-tickets` → `302 http://localhost:3000/login`.
- **Evidência:** saída de cada comando.

### C11 — Guarda da área de organizador
- **Tipo:** http
- **Passos:**
  ```bash
  curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" "$WEB/organizer/events"
  login participante@catraca.dev catraca123 /tmp/jp3.txt
  curl -s -b /tmp/jp3.txt -w "\n%{http_code}\n" "$WEB/organizer/events" | grep -oE "Acesso restrito a organizadores|^[0-9]{3}$"
  curl -s -b /tmp/jn.txt -w "\n%{http_code}\n" "$WEB/organizer/events" | grep -oE "Acesso restrito a organizadores|^[0-9]{3}$"
  login org.b@catraca.dev catraca123 /tmp/jb3.txt
  curl -s -b /tmp/jb3.txt -o /dev/null -w "%{http_code}\n" "$WEB/organizer/events"
  ```
- **Esperado:** visitante → `302 http://localhost:3000/login`; participante da seed → `Acesso restrito a organizadores` e `403`; participante recém-cadastrado do C08 → `Acesso restrito a organizadores` e `403`; organizador B → `200`.
- **Evidência:** saída de cada comando.

### C12 — Arquivos de harness e documentação
- **Tipo:** command
- **Passos:**
  ```bash
  grep -nE "\./scripts/up\.sh|\./scripts/down\.sh|\./scripts/gates\.sh" AGENTS.md
  grep -niE "^#+ .*(regras|mapa dos artefatos)" AGENTS.md
  grep -niE "relat[óo]rio|project-state\.json|wave paralela|evaluate-feature" AGENTS.md | head
  grep -n "AGENTS.md" CLAUDE.md
  jq -r '.features | to_entries[] | "\(.key) \(.value.status) \(.value | has("latestReport"))"' project-state.json
  grep -niE "^#+ .*(como rodar|endere[çc]os|credenciais|mapa dos artefatos|decis[õo]es)" README.md
  grep -cE "org\.a@catraca\.dev|org\.b@catraca\.dev|participante@catraca\.dev|catraca-partner-key|localhost:3000" README.md
  ```
- **Esperado:** o `AGENTS.md` cita os três comandos, tem seções de regras e de mapa dos artefatos e descreve as regras do processo (relatórios imutáveis, `project-state.json`, wave paralela, avaliação independente); o `CLAUDE.md` referencia o `AGENTS.md`; o `jq` lista F01–F07, cada uma com status e `true` para `latestReport`; o README tem as cinco seções; a contagem final é ≥ 5 (as três contas, a chave e o endereço aparecem).
- **Evidência:** saída de cada comando.

### C13 — Ambiente isolado em paralelo (suporte às worktrees)
- **Tipo:** command
- **Passos:**
  ```bash
  COMPOSE_PROJECT_NAME=catraca-alt WEB_PORT=3100 ./scripts/up.sh; echo "exit=$?"
  curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3100/health
  curl -s -o /dev/null -w "%{http_code}\n" "$WEB/health"
  COMPOSE_PROJECT_NAME=catraca-alt WEB_PORT=3100 ./scripts/down.sh
  docker ps --filter "label=com.docker.compose.project=catraca-alt" -q | wc -l
  ```
- **Esperado:** o segundo ambiente sobe (`exit=0`, `200` na porta 3100) enquanto o principal continua respondendo `200`; depois do down, a contagem é `0`.
- **Evidência:** saída de cada comando.

## Mapeamento de Critérios

| Critério | Itens |
|---|---|
| F01-AC01 | C01, C02 |
| F01-AC02 | C03 |
| F01-AC03 | C04 |
| F01-AC04 | C05, C06 |
| F01-AC05 | C07, C01 |
| F01-AC06 | C08, C09 |
| F01-AC07 | C02, C10 |
| F01-AC08 | C11 |
| F01-AC09 | C12 |
| Capacidade de isolamento (`COMPOSE_PROJECT_NAME`/`WEB_PORT`, sem critério próprio) | C13 |

### Não pertencem a este contrato
- XF01 [F01→F02] — pertence ao contrato da F02
- XF02 [F01→F03] — pertence ao contrato da F03
