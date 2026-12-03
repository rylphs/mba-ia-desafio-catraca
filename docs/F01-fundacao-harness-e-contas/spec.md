# Spec Técnica: F01. Fundação, Harness e Contas

**Complexidade:** medium

## 1. Visão Técnica

**O quê:** a base do projeto inteiro. Um servidor Node.js 24 LTS + TypeScript com Fastify, que serve HTML renderizado no servidor (EJS) e, mais tarde, rotas JSON. PostgreSQL 16 acessado via Kysely, com migrations em TypeScript. Tudo roda em Docker Compose e é controlado por três scripts: `up`, `down` e `gates`. Sobre essa base, a F01 entrega contas (cadastro de participante, login e logout), sessões guardadas no banco, a guarda de acesso da área `/organizer/*`, o layout comum, a seed idempotente e os arquivos de harness para agentes (`AGENTS.md`, `CLAUDE.md`, `project-state.json`, `README.md`).

**Por quê:** todas as features seguintes dependem de um ambiente que sobe com um único comando a partir de um clone limpo, de um banco com migrations versionadas, de uma forma única de saber "quem está logado e com qual papel" e de um comando de gates que roda os testes de forma determinística. Também precisam de um `AGENTS.md` que leve as regras do processo para agentes que nunca viram este repositório. Decidir essas convenções uma vez, aqui, evita que cada feature invente a sua.

**Escopo:**

**Incluído:**
- Projeto Node/TS: `package.json`, `tsconfig.json`, ESLint, Vitest, estrutura `src/` e `tests/`.
- `Dockerfile` (multi-stage) e `docker-compose.yml` com os serviços `db` e `app`, e no profile `test` os serviços `db-test` e `gates`.
- `scripts/up.sh`, `scripts/down.sh`, `scripts/gates.sh` (com isolamento por `COMPOSE_PROJECT_NAME`/`WEB_PORT`).
- Configuração por variáveis de ambiente com valores padrão documentados (sem chave de pagamento).
- Migrations iniciais (`users`, `sessions`), migrator e seed idempotente rodando a cada `up`.
- `GET /health`, página inicial `/` (estrutura da vitrine, que a F02 preenche), layout e cabeçalho por papel.
- `/signup`, `/login`, `POST /logout`; sessões em tabela própria com cookie HTTP-only assinado.
- Guardas `requireOrganizer` e `requireParticipant`; páginas provisórias em `/organizer/events` (F02 substitui) e `/my-tickets` (F03 substitui).
- Mensagens de feedback (flash) entre redirecionamentos.
- Helpers de formatação de data (`America/Sao_Paulo`) e dinheiro (`R$ 1.234,56`) usados pelas features seguintes.
- `AGENTS.md`, `CLAUDE.md`, `project-state.json`, `README.md`.

**Excluído (outras features):**
- Eventos, vitrine com conteúdo, compra, gateway, API de parceiros, check-in, cancelamento, painel (F02–F07).
- Proteção CSRF dedicada: fica coberta por cookie `SameSite=Lax` e formulários só por POST (decisão D9).

**Contratos de saída (Provê, implícitos no PRD):** a F01 não declara "Provê" de dados, mas entrega às features seguintes:
- `request.user` (`{ id, name, email, role }` ou `null`), preenchido por um hook global de sessão.
- `requireOrganizer` e `requireParticipant`, para colocar como `preHandler` das rotas.
- `db` (instância Kysely tipada), `withTransaction` e o padrão de migrations numeradas.
- Layout EJS (`layout.ejs`) e helpers `formatMoney`, `formatDateTime`, `setFlash`.
- O helper `newId(prefix)` para IDs em texto com prefixo (`usr_`, `evt_`, `tkt_`…).
- Os helpers de teste `buildTestApp`, `resetDb`, `loginAs` e `createUser`.

## 2. Impacto na Arquitetura

Componentes afetados (todos novos):
- Infraestrutura: `Dockerfile`, `docker-compose.yml`, `docker/entrypoint.sh`, `scripts/*.sh`
- Servidor: `src/server.ts`, `src/app.ts`, `src/config.ts`
- Dados: `src/db/*`, `src/db/migrations/*`, `src/seed/seed.ts`
- Contas: `src/auth/*`
- Web: `src/web/*`, `src/views/*`
- Harness: `AGENTS.md`, `CLAUDE.md`, `project-state.json`, `README.md`

```mermaid
graph TD
    U[Navegador] -->|"HTTP :WEB_PORT"| APP["app (Fastify)"]
    APP --> HOOK["hook de sessão: request.user"]
    HOOK --> ROUTES["rotas: /, /health, /signup, /login, /logout, /organizer/*, /my-tickets"]
    ROUTES --> GUARD["guards: requireOrganizer / requireParticipant"]
    ROUTES --> VIEWS["views EJS + layout"]
    ROUTES --> DB[("db: PostgreSQL 16")]
    ENTRY["entrypoint: migrate, seed, server"] --> DB
    UP["scripts/up.sh"] -->|"docker compose up --build --wait"| ENTRY
    GATES["scripts/gates.sh"] -->|"compose profile test"| GT["gates: lint + typecheck + vitest"]
    GT --> DBT[("db-test: PostgreSQL tmpfs")]
```

**Fluxo de subida:** `up.sh` → `docker compose up -d --build --wait` → o container `app` roda `docker/entrypoint.sh`: `node dist/db/migrate.js` → `node dist/seed/seed.js` → `exec node dist/server.js`. O healthcheck do Compose consulta `GET /health`, e `up.sh` confirma com `curl` até 120 s.

**Fluxo dos gates:** `gates.sh` usa o projeto Compose `${COMPOSE_PROJECT_NAME:-catraca}-gates` (separado do ambiente em execução) e roda `docker compose --profile test run --rm --build gates`. O serviço `gates` depende de `db-test` (Postgres com dados em `tmpfs`) e executa `npm run lint && npm run typecheck && npm test`. Um `trap` em `gates.sh` sempre roda `down -v --remove-orphans` no projeto de gates.

## 3. Decisões Técnicas

| Decisão | Abordagem escolhida | Alternativa considerada | Trade-off |
|---|---|---|---|
| D1 Framework HTTP | Fastify 5 + `@fastify/view` (EJS), `@fastify/formbody`, `@fastify/cookie` | Express 5; Hono + JSX | `fastify.inject()` permite testar rotas sem abrir porta; ecossistema menor que o do Express |
| D2 Acesso ao banco | Kysely + `pg`, migrations do Kysely em TS (`FileMigrationProvider`) | SQL puro; Prisma; Drizzle | SQL explícito e tipado, com transações e `FOR UPDATE` diretos (essenciais para R07); exige escrever as interfaces das tabelas à mão |
| D3 Sessões | Tabela `sessions` própria; cookie `catraca_sid` assinado, HTTP-only, `SameSite=Lax`, com token aleatório de 32 bytes; o banco guarda só o SHA-256 do token | `@fastify/session`; JWT | Pouco código e logout que invalida de verdade; uma consulta ao banco por requisição |
| D4 Onde os gates rodam | Em container (`gates`, imagem do stage `dev`) contra `db-test` em tmpfs, num projeto Compose separado | No Node do host | Determinístico e só exige Docker; a primeira execução é mais lenta por causa do build |
| D5 Testes | Vitest com `fileParallelism: false`, banco real (`db-test`) e `TRUNCATE` entre testes | Banco em memória (pg-mem) | Comportamento real do Postgres (locks, constraints); a suíte roda em série |
| D6 Validação | Zod nos formulários e no `config.ts` | Validação manual; JSON Schema do Fastify | Mensagens controladas em pt-BR; uma dependência a mais |
| D7 Hash de senha | `bcryptjs` com custo 10 | `argon2` (nativo) | Puro JS, sem compilação nativa na imagem; mais lento que argon2, aceitável aqui |
| D8 IDs | Texto com prefixo + 12 caracteres aleatórios base32 minúsculo (`usr_k3f9…`), gerados por `newId(prefix)` | UUID; serial | Legível e no formato da API de parceiros (`evt_…`, `tkt_…`); a unicidade é garantida pela PK |
| D9 CSRF | Cookie `SameSite=Lax` + mudanças de estado só por POST | Token CSRF por formulário | Suficiente para o MVP local; registrado como risco aceito |
| D10 Flash | Cookie assinado `catraca_flash` de curta duração, lido e apagado no próximo GET | Flash na sessão | Funciona também para visitantes sem sessão |
| D11 Runtime e imagens | `node:24-bookworm-slim` (Node 24 LTS), `postgres:16-alpine` | Imagem alpine do Node | Glibc evita surpresas com dependências; imagem um pouco maior |
| D12 Fuso | `TZ=America/Sao_Paulo` nos containers; datas gravadas em `timestamptz` e formatadas com `Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' })` | UTC na interface | Um fuso só, conforme o PRD |
| D13 Porta do banco | O banco não é exposto ao host; acesso de diagnóstico por `docker compose exec db psql` | Expor 5432 | Evita conflito de portas entre worktrees; contratos usam `docker compose exec` |
| D14 Nomes das pastas de feature | kebab-case sem acentos: `docs/F01-fundacao-harness-e-contas/` etc. | Remover os caracteres acentuados | Caminhos legíveis e estáveis |

**Suposições registradas:**
- Volume de dados `pgdata` mantido no `down` padrão (prova a idempotência da seed); `down.sh --volumes` remove.
- `SESSION_SECRET` tem um valor padrão de desenvolvimento documentado; não é segredo de pagamento e permite subir sem configuração (F01-AC05).
- Sessão expira em 7 dias; sessões expiradas são tratadas como visitante e removidas oportunamente no login.
- O layout usa HTML semântico mínimo e um CSS inline pequeno; design não é avaliado.

## 4. Visão dos Componentes

**Infraestrutura e harness:**

| Caminho | Novo/Modificado | Propósito | Responsabilidades |
|---|---|---|---|
| `package.json` | Novo | Dependências e scripts | `build`, `start`, `dev`, `lint`, `typecheck`, `test`, `migrate`, `seed`; aliases `up`/`down`/`gates` chamando os scripts |
| `tsconfig.json` | Novo | Compilação TS | `strict`, `module`/`moduleResolution` `NodeNext`, saída em `dist/` |
| `eslint.config.js` | Novo | Lint | flat config com `typescript-eslint` recommended |
| `vitest.config.ts` | Novo | Testes | `fileParallelism: false`, `globalSetup` que roda as migrations no `db-test` |
| `Dockerfile` | Novo | Imagens | stage `dev` (deps completas: usado pelos gates); stage `build` (tsc); stage `runtime` (deps de produção + `dist` + `src/views`) |
| `docker-compose.yml` | Novo | Serviços | `db` (volume `pgdata`, healthcheck `pg_isready`), `app` (porta `${WEB_PORT:-3000}:3000`, healthcheck em `/health`, `depends_on: db: service_healthy`), profile `test`: `db-test` (tmpfs) e `gates` |
| `docker/entrypoint.sh` | Novo | Inicialização do app | migrate → seed → `exec node dist/server.js`; `set -e` |
| `scripts/up.sh` | Novo | Subir | `docker compose up -d --build --wait`; espera `/health` por até 120 s; imprime `$WEB`, `$API` e as credenciais; em falha, mostra as últimas 50 linhas de log e sai com 1 |
| `scripts/down.sh` | Novo | Derrubar | `docker compose --profile test down --remove-orphans` (`--volumes` opcional) e também derruba o projeto `-gates` |
| `scripts/gates.sh` | Novo | Gates | projeto `${COMPOSE_PROJECT_NAME:-catraca}-gates`; `run --rm --build gates`; `trap` com `down -v`; repassa o exit code |
| `.dockerignore`, `.gitignore` | Novo/Mod. | Higiene | ignora `node_modules`, `dist`; `.gitignore` mantém a linha `DESAFIO.md` |

**Servidor:**

| Caminho | Novo/Modificado | Propósito | Responsabilidades |
|---|---|---|---|
| `src/config.ts` | Novo | Configuração | Zod sobre `process.env`: `DATABASE_URL`, `PORT` (3000), `SESSION_SECRET` (padrão dev), `NODE_ENV`; exporta `config` congelado |
| `src/app.ts` | Novo | Fábrica do app | `buildApp({ db, config })`: registra cookie, formbody, view (EJS + layout), hook de sessão, flash, rotas de F01 e um ponto de registro para as rotas das features seguintes; error handler (404/500 em HTML) |
| `src/server.ts` | Novo | Entrada | cria `db`, `buildApp`, `listen` em `0.0.0.0:PORT`; encerra com elegância em SIGTERM/SIGINT |
| `src/lib/ids.ts` | Novo | IDs | `newId(prefix)` |
| `src/routes/health.ts` | Novo | Saúde | `GET /health` → `200 {"status":"ok"}` depois de `SELECT 1` |
| `src/routes/home.ts` | Novo | Vitrine (estrutura) | `GET /` renderiza `home.ejs` (lista vazia até a F02) |

**Dados:**

| Caminho | Novo/Modificado | Propósito | Responsabilidades |
|---|---|---|---|
| `src/db/database.ts` | Novo | Conexão | `createDb(url)` → `Kysely<Database>` com `PostgresDialect`; `withTransaction(db, fn)` |
| `src/db/schema.ts` | Novo | Tipos | interfaces `UsersTable`, `SessionsTable`, `Database` (as features seguintes estendem) |
| `src/db/migrate.ts` | Novo | CLI de migrations | `Migrator` + `FileMigrationProvider` em `dist/db/migrations`; falha com exit 1 |
| `src/db/migrations/0001_users_sessions.ts` | Novo | Schema inicial | cria `users` e `sessions` (ver Seção 6) |
| `src/seed/seed.ts` | Novo | Seed | upsert das 3 contas por e-mail (`ON CONFLICT (email) DO UPDATE SET name, password_hash, role`); log `seed: 3 accounts upserted` |

**Contas:**

| Caminho | Novo/Modificado | Propósito | Responsabilidades |
|---|---|---|---|
| `src/auth/passwords.ts` | Novo | Senhas | `hashPassword`, `verifyPassword` (bcryptjs) |
| `src/auth/sessions.ts` | Novo | Sessões | `createSession(userId)` → token; `findSessionUser(token)`; `destroySession(token)`; hook `onRequest` que preenche `request.user` |
| `src/auth/guards.ts` | Novo | Acesso | `requireOrganizer` (visitante → 302 `/login`; não organizador → 403 `Acesso restrito a organizadores`); `requireParticipant` (visitante → 302 `/login`; organizador → 403) |
| `src/auth/validation.ts` | Novo | Validação | schemas Zod `signupSchema`, `loginSchema` com as mensagens do PRD |
| `src/auth/routes.ts` | Novo | Rotas | `GET/POST /signup`, `GET/POST /login`, `POST /logout` |
| `src/organizer/placeholder.ts` | Novo | Provisório | `GET /organizer/events` protegido por `requireOrganizer`, renderiza "Meus eventos" vazio (a F02 substitui) |
| `src/tickets/placeholder.ts` | Novo | Provisório | `GET /my-tickets` protegido por `requireParticipant`, renderiza "Meus ingressos" vazio (a F03 substitui) |

**Web:**

| Caminho | Novo/Modificado | Propósito | Responsabilidades |
|---|---|---|---|
| `src/web/flash.ts` | Novo | Flash | `setFlash(reply, msg)`, leitura automática para `reply.locals.flash` |
| `src/web/format.ts` | Novo | Formatação | `formatMoney(cents)` → `R$ 1.234,56`; `formatDateTime(date)` → `dd/mm/aaaa hh:mm` em `America/Sao_Paulo` |
| `src/views/layout.ejs` | Novo | Layout | `<html lang="pt-BR">`, cabeçalho, flash, corpo |
| `src/views/partials/header.ejs` | Novo | Cabeçalho | links por papel (Vitrine; Criar conta/Entrar; Meus ingressos; Meus eventos; botão Sair) |
| `src/views/home.ejs`, `signup.ejs`, `login.ejs`, `error.ejs`, `organizer/events-placeholder.ejs`, `tickets/my-tickets-placeholder.ejs` | Novo | Páginas | formulários e mensagens do PRD |

**Harness para agentes:**

| Caminho | Novo/Modificado | Propósito | Responsabilidades |
|---|---|---|---|
| `AGENTS.md` | Novo | Porta de entrada dos agentes | comandos, regras do projeto, fluxo SDD, regras do processo (ver abaixo), mapa dos artefatos |
| `CLAUDE.md` | Novo | Ponteiro | uma linha `@AGENTS.md` + frase "As instruções do projeto estão em AGENTS.md" |
| `project-state.json` | Novo | Estado | todas as features F01–F07 (schema na Seção 6) |
| `README.md` | Novo | Documentação | seções Como rodar, Endereços, Credenciais, Mapa dos artefatos, PRs da wave paralela, Decisões (as duas últimas com marcadores a completar) |

**Conteúdo obrigatório do `AGENTS.md`** (o `DESAFIO.md` não fica no repositório, então as regras do processo vivem aqui):
1. **Comandos:** `./scripts/up.sh`, `./scripts/down.sh [--volumes]`, `./scripts/gates.sh`; endereços `$WEB`/`$API`; credenciais da seed; chave de parceiro; como isolar ambientes em paralelo (`COMPOSE_PROJECT_NAME=catraca-f05 WEB_PORT=3105 ./scripts/up.sh`).
2. **Regras do produto:** o PRD (`docs/PRD.md`, Seção 6 "Regras de Negócio") é a fonte normativa; strings literais, rotas e códigos de erro nunca mudam; a interface é em pt-BR e os identificadores de código em inglês; documentos em pt-BR.
3. **Fluxo SDD:** `prd-writer` → `spec-writer` (spec, plano, contrato) → `implement-feature` → `evaluate-feature`, na ordem das waves do PRD.
4. **Regras do processo:**
   - Quem implementa não avalia. A avaliação roda em subagente novo, sem contexto, ou em sessão separada, contra `contract.md`.
   - Cada avaliação gera um relatório novo em `docs/<F>/reports/<YYYYMMDD-HHMMSS>-eval.md`, com data, commit avaliado, ferramenta, modelo e veredito por item com evidência. Um relatório commitado nunca é alterado (`git log -- <relatório>` mostra um único commit).
   - Item reprovado volta para correção (`implement-feature` em modo de correção) e para uma nova avaliação, até o relatório mais recente aprovar tudo.
   - `project-state.json` diz o status de cada feature (`pending` → `specified` → `in_progress` → `implemented` → `changes_requested` → `done`) e o caminho de `latestReport`. Só o avaliador marca `done`. Na entrega, o arquivo precisa bater com a realidade e todos os caminhos precisam existir.
   - Wave paralela (Wave 5: F05 + F06): cada feature na sua branch/worktree, ao mesmo tempo, integradas à `main` por PRs. A prova é que o primeiro commit de cada PR seja anterior ao último commit do outro. Os PRs ficam listados no README.
   - Os gates passam na `main`. Depois do último merge, rodar o roteiro completo contra a `main`, a partir de um clone limpo.
   - Seções obrigatórias do README: Como rodar, Endereços, Credenciais, Mapa dos artefatos (PRD, pasta de cada feature, estado, `AGENTS.md`, links dos PRs da wave paralela) e Decisões (stack e porquê, como R07 foi garantida sob concorrência, como a resposta assíncrona do gateway foi implementada, como a avaliação foi isolada do implementador).
   - Commits: um por etapa do plano, mensagens `feat(Fxx): …`, `fix(Fxx): …`, `eval(Fxx): …`, `chore: …`; nunca `git add -A`.
5. **Mapa dos artefatos:** `docs/PRD.md`; `docs/<Fxx-…>/{spec,plan,contract}.md` e `reports/`; `project-state.json`; `.claude/skills/`; `scripts/`.

## 5. Contratos de API

Rotas HTTP da F01 (HTML, formulários `application/x-www-form-urlencoded`):

| Método | Caminho | Acesso | Sucesso | Falhas |
|---|---|---|---|---|
| GET | `/health` | público | `200` `{"status":"ok"}` | `503` `{"status":"unavailable"}` se o banco não responder |
| GET | `/` | público | `200` HTML (vitrine; vazia na F01) | — |
| GET | `/signup` | público (logado → 302 `/`) | `200` formulário | — |
| POST | `/signup` | público | `302` `Location: /`, `Set-Cookie: catraca_sid=…`, flash `Conta criada com sucesso` | `422` com o formulário e a mensagem de erro |
| GET | `/login` | público | `200` formulário | — |
| POST | `/login` | público | `302` → `/organizer/events` (organizador) ou `/` (participante), `Set-Cookie: catraca_sid` | `401` com o formulário e `E-mail ou senha inválidos` |
| POST | `/logout` | qualquer | `302` `Location: /`, cookie apagado, linha da sessão removida | — |
| GET | `/organizer/events` | `requireOrganizer` | `200` "Meus eventos" (provisório) | visitante `302` `/login`; participante `403` `Acesso restrito a organizadores` |
| GET | `/my-tickets` | `requireParticipant` | `200` "Meus ingressos" (provisório) | visitante `302` `/login`; organizador `403` `Acesso restrito a participantes` |

**POST `/signup`:**

| Campo | Tipo | Obrigatório | Validação | Mensagem de erro |
|---|---|---|---|---|
| `name` | texto | sim | trim, 1–100 caracteres | `Informe seu nome` |
| `email` | texto | sim | trim + minúsculas, formato de e-mail, único | `E-mail inválido` / `E-mail já cadastrado` |
| `password` | texto | sim | ≥ 8 caracteres | `A senha deve ter pelo menos 8 caracteres` |

Qualquer campo extra (ex.: `role=organizer`) é ignorado; o papel é sempre `participant`. A primeira falha na ordem name → email → password é exibida; nome e e-mail digitados são mantidos.

Exemplo: `name=Ana&email=ana%40example.com&password=segredo123` → `302 Location: /`.

**POST `/login`:** campos `email`, `password`. E-mail desconhecido ou senha errada → mesma resposta `401` com `E-mail ou senha inválidos`.

**Página de erro:** 404 → `error.ejs` com `Página não encontrada`; 500 → `Erro interno` (sem stack em produção).

## 6. Modelo de Dados

**Tabela: `users`**

| Coluna | Tipo | Nulo | Padrão | Descrição |
|---|---|---|---|---|
| `id` | `text` | não | — | `usr_` + 12 caracteres aleatórios |
| `name` | `text` | não | — | 1–100 caracteres |
| `email` | `text` | não | — | sempre minúsculo e sem espaços |
| `password_hash` | `text` | não | — | bcrypt |
| `role` | `text` | não | — | `organizer` ou `participant` |
| `created_at` | `timestamptz` | não | `now()` | — |

**Tabela: `sessions`**

| Coluna | Tipo | Nulo | Padrão | Descrição |
|---|---|---|---|---|
| `token_hash` | `text` | não | — | SHA-256 hex do token do cookie |
| `user_id` | `text` | não | — | dono da sessão |
| `created_at` | `timestamptz` | não | `now()` | — |
| `expires_at` | `timestamptz` | não | — | `created_at + 7 dias` |

**Índices e restrições:**

| Nome | Tipo | Definição | Propósito |
|---|---|---|---|
| `users_pkey` | PRIMARY KEY | `users(id)` | — |
| `users_email_key` | UNIQUE | `users(email)` | e-mail único (upsert da seed) |
| `users_role_check` | CHECK | `role IN ('organizer','participant')` | papéis válidos |
| `users_name_check` | CHECK | `char_length(name) BETWEEN 1 AND 100` | — |
| `sessions_pkey` | PRIMARY KEY | `sessions(token_hash)` | — |
| `sessions_user_id_fkey` | FOREIGN KEY | `user_id REFERENCES users(id) ON DELETE CASCADE` | — |
| `sessions_user_id_idx` | btree | `sessions(user_id)` | limpeza por usuário |

**Migration `0001_users_sessions` (SQL equivalente):**
```sql
CREATE TABLE users (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('organizer','participant')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions(user_id);
```

**Seed:** IDs estáveis para as contas da seed (`usr_seedorga001`, `usr_seedorgb001`, `usr_seedpart001`), `ON CONFLICT (email) DO UPDATE` que repõe nome, hash e papel. Rodar N vezes deixa exatamente 3 linhas com esses e-mails.

**`project-state.json` (schema):**
```json
{
  "project": "catraca",
  "prd": "docs/PRD.md",
  "statusFlow": ["pending", "specified", "in_progress", "implemented", "changes_requested", "done"],
  "features": {
    "F01": {
      "name": "Fundação, Harness e Contas",
      "wave": 1,
      "folder": "docs/F01-fundacao-harness-e-contas",
      "status": "specified",
      "branch": null,
      "pr": null,
      "latestReport": null,
      "lastEvaluatedCommit": null
    }
  }
}
```
Pastas: `F01-fundacao-harness-e-contas`, `F02-gestao-de-eventos-e-vitrine`, `F03-compra-de-ingressos-e-gateway-simulado`, `F04-api-de-parceiros`, `F05-check-in`, `F06-acerto-do-cancelamento`, `F07-painel-do-evento`. Estado inicial: F01 `specified`, as demais `pending`.

## 7. Estratégia de Testes

**Estrutura:**

| Arquivo | Tipo | Alvo | Meta |
|---|---|---|---|
| `tests/helpers/app.ts` | Helper | `buildTestApp()`, `resetDb()` (TRUNCATE de todas as tabelas exceto `kysely_migration*`), `createUser()`, `loginAs()` (devolve o cookie) | reutilizado pelas features seguintes |
| `tests/global-setup.ts` | Setup | roda as migrations no `db-test` uma vez | — |
| `tests/health.test.ts` | Integração | `/health` | 100% |
| `tests/auth/signup.test.ts` | Integração | `POST /signup` | todas as mensagens |
| `tests/auth/login.test.ts` | Integração | login/logout | — |
| `tests/auth/guards.test.ts` | Integração | guardas | — |
| `tests/seed/seed.test.ts` | Integração | seed | — |
| `tests/web/format.test.ts` | Unitário | `formatMoney`, `formatDateTime` | — |
| `tests/lib/ids.test.ts` | Unitário | `newId` | — |

**Funções de teste (aceite):**

| Teste | Descrição | Asserções | Critério |
|---|---|---|---|
| `health returns ok` | GET `/health` | `200`, `{"status":"ok"}` | F01-AC01 |
| `signup creates participant and logs in` | POST válido | `302 /`, cookie, linha com `role=participant`, flash `Conta criada com sucesso` no GET seguinte | F01-AC06 |
| `signup ignores injected role` | POST com `role=organizer` | papel `participant`; `/organizer/events` → 403 | F01-AC06, F01-AC08 |
| `signup rejects duplicate email (case-insensitive)` | `ANA@x.com` depois de `ana@x.com` | `422`, `E-mail já cadastrado` | F01-AC06 |
| `signup rejects invalid email` | `ana@` | `E-mail inválido` | F01-AC06 |
| `signup rejects short password` | 7 caracteres | `A senha deve ter pelo menos 8 caracteres` | F01-AC06 |
| `signup rejects empty name` | nome em branco | `Informe seu nome` | F01-AC06 |
| `password stored hashed` | após o cadastro | `password_hash` começa com `$2` e ≠ senha | F01-AC06 |
| `organizer login redirects to organizer area` | seed org A | `302 /organizer/events` | F01-AC07 |
| `participant login redirects to home` | seed participante | `302 /` | F01-AC07 |
| `wrong password and unknown email share message` | dois casos | `401`, `E-mail ou senha inválidos` | F01-AC07 |
| `logout destroys session` | login → logout → `/my-tickets` | linha removida; `302 /login` | F01-AC07 |
| `visitor redirected from organizer area` | sem cookie | `302 /login` | F01-AC08 |
| `participant forbidden in organizer area` | seed e recém-cadastrado | `403`, `Acesso restrito a organizadores` | F01-AC08 |
| `expired session treated as visitor` | `expires_at` no passado | `302 /login` | F01-AC08 |
| `seed is idempotent` | `runSeed()` duas vezes | sem erro; exatamente 3 contas da seed; senhas conferem | F01-AC03 |
| `formatMoney formats BRL` | 35000 → `R$ 350,00`; 123456 → `R$ 1.234,56` | — | suporte |
| `formatDateTime uses Sao Paulo` | `2026-12-05T00:00:00Z` → `04/12/2026 21:00` | — | suporte |

Os critérios de harness (F01-AC01–AC05, AC09) são verificados por comando no `contract.md`, porque dependem de Docker e do repositório inteiro, não do código da aplicação. A F01 não tem critério cross-feature próprio: XF01 [F01→F02] pertence ao contrato da F02, e XF02 [F01→F03] ao da F03. Os helpers `loginAs`/`createUser` existem para que esses contratos sejam fáceis de exercitar.
