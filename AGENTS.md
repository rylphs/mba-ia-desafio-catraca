# AGENTS.md — Catraca

Porta de entrada para agentes de código (Claude Code, Codex, Gemini CLI, Cursor) e para quem trabalha neste repositório. Leia inteiro antes de mudar qualquer coisa.

A Catraca vende ingressos para eventos pequenos: vitrine e compra pelo participante, gestão pelo organizador (edição, publicação, cancelamento, check-in, painel) e uma API de parceiros. A fonte normativa do produto é o PRD: [`docs/PRD.md`](docs/PRD.md), em especial a Seção 6 ("Regras de Negócio" R01–R13 e "Status do Ingresso").

## Comandos

Pré-requisitos no host: Docker (com Compose v2), Git e Node.js LTS. Todo o resto roda em containers.

| O quê | Comando |
|---|---|
| Subir tudo (build, banco, migrations, seed, app) | `./scripts/up.sh` |
| Derrubar tudo que a subida iniciou | `./scripts/down.sh` (`./scripts/down.sh --volumes` também apaga os dados) |
| Gates (lint + typecheck + testes automatizados) | `./scripts/gates.sh` |

- Endereços: produto `$WEB = http://localhost:3000`; API de parceiros `$API = http://localhost:3000` (rotas em `/api/partner`).
- Contas da seed (senha `catraca123`): `org.a@catraca.dev` (Organizador A), `org.b@catraca.dev` (Organizador B), `participante@catraca.dev` (Participante).
- Chave de parceiro (cabeçalho `X-Api-Key`): `catraca-partner-key`.
- Banco para diagnóstico: `docker compose exec db psql -U catraca -d catraca` (o Postgres não é exposto ao host).
- **Ambientes isolados em paralelo** (uma worktree por feature): use nome de projeto e porta próprios em todos os comandos, por exemplo
  `COMPOSE_PROJECT_NAME=catraca-f05 WEB_PORT=3105 ./scripts/up.sh` e `COMPOSE_PROJECT_NAME=catraca-f05 WEB_PORT=3105 ./scripts/down.sh`.
  Os gates sempre usam o projeto `<nome>-gates`, separado do ambiente no ar.
- Os gates rodam contra um Postgres de teste descartável (`db-test`, em tmpfs). Testes rodam em série (`fileParallelism: false`) e limpam o banco com `resetDb()`.

## Regras do produto

1. O PRD é a fonte de verdade. Toda regra é citada pelo ID (R01–R13); todo critério de aceite tem ID (`F03-AC01`, `XF04`).
2. Strings literais, rotas, payloads, valores de status e códigos de erro fixados no PRD nunca mudam (ex.: `Ingressos esgotados`, `sold_out`, `Entrada liberada`).
3. A interface é em português (pt-BR); datas em `America/Sao_Paulo` (`dd/mm/aaaa hh:mm`); dinheiro `R$ 1.234,56` com espaço comum (use `formatMoney`/`formatDateTime` de `src/web/format.ts`).
4. Identificadores de código em inglês; documentos do projeto (PRD, spec, plano, contrato, relatórios) em pt-BR.
5. Vagas, ciclo de vida do ingresso e cancelamento atravessam features: nunca crie um caminho paralelo. A vitrine e a API de parceiros usam o mesmo serviço de compra; check-in, cancelamento e painel leem os mesmos status.
6. O modo padrão usa o gateway simulado, sem nenhuma chave real. Atrasos só podem ser encurtados em testes (`GATEWAY_DELAY_SCALE`).

## Convenções de código

- Node 24 + TypeScript estrito (ESM, `NodeNext`), Fastify 5 + EJS (`src/views`), Kysely + `pg`, Zod, Vitest.
- `buildApp({ db, config })` em `src/app.ts`; cada feature registra suas rotas em `registerRoutes`.
- Migrations em `src/db/migrations/NNNN_nome.ts`, registradas na ordem em `src/db/migrations/index.ts`; tipos das tabelas em `src/db/schema.ts`.
- IDs em texto com prefixo: `newId('evt')` → `evt_k3f9q2m7xw4a`.
- Sessão: `request.user` (`{ id, name, email, role }` ou `null`); guardas `requireOrganizer` e `requireParticipant` (`src/auth/guards.ts`) como `preHandler`.
- Mensagens entre redirecionamentos: `setFlash(reply, msg)`.
- Eventos (`src/events/`): leia e altere eventos só pelo serviço (`createEvent`, `updateEvent`, `publishEvent`, `cancelEvent`) e pelas consultas de `repository.ts` (`findOwnedEvent`, `findPublicEvent`, `listShowcaseEvents`). `events.occupied_seats` (pendentes + confirmados) é o contador de vagas; o banco garante `0 ≤ occupied_seats ≤ capacity`.
- **Pontos de extensão das páginas de evento** (`src/events/extensions.ts`): `registerRoutes(app, db, ext)` recebe `ext` e cada feature se pluga sem editar os arquivos da F02:
  - `ext.publicEventSections.push({ id, order, template, load })` → seção em `/events/{id}` (compra, F03);
  - `ext.managementSections.push({ id, order, template, load })` → seção na página de gestão `/organizer/events/{id}` (check-in F05, painel F07);
  - `ext.cancellationHooks.push(async (trx, event) => …)` → roda na mesma transação do cancelamento, depois do status `cancelled`; se lançar erro, o cancelamento inteiro é desfeito (acerto dos ingressos, F06).
  - `template` é um caminho sob `src/views`, renderizado com `{ event, user, fmt, ...await load(ctx), ...sectionData[id] }`. Para responder a um POST da sua seção, use `loadOwnedEventOr404(db, request, reply)` + `renderManagePage({ ..., sectionData })` (`src/events/manage-page.ts`) ou `renderPublicEventPage` (`src/events/public-routes.ts`).
- **Compra e ingressos** (`src/tickets/`): `purchaseTicket(db, { eventId, buyer: { userId } | { email }, channel, cardNumber }, { delayScale: config.GATEWAY_DELAY_SCALE })` é o **único** caminho de compra (vitrine e API de parceiros). Ele devolve `{ ok: true, ticket }` ou `{ ok: false, reason: 'invalid_card' | 'sold_out' | 'event_not_available' }`. Vagas disponíveis só via `availableSeats(event)`.
  - Invariante: `events.occupied_seats` = ingressos `pending` + `confirmed`. Quem muda o status de um ingresso de/para esses dois mantém o contador na mesma transação.
  - Ordem de locks: **linha do evento primeiro, depois os ingressos** (compra, resolução do gateway e cancelamento seguem essa ordem; quebrar a ordem causa deadlock ou corrida).
  - Respostas do gateway: só alteram ingressos `WHERE status = 'pending'` (`applyGatewayResponse`/`resolveTicket`); o worker (`startGatewayWorker`, ligado em `src/server.ts`) aplica as tentativas vencidas de `payment_attempts` a cada 250 ms.
  - Testes: `tests/helpers/tickets.ts` (`buyAs`, `buyTicket`, `CARDS`, `resolveAllDue`). `buildApp` nunca liga o worker; `GATEWAY_DELAY_SCALE < 1` só é aceito com `NODE_ENV=test`.
- **API de parceiros** (`src/partner/`): plugin Fastify encapsulado em `/api/partner` (`registerPartnerApi`). Dentro dele, a chave (`X-Api-Key` = `PARTNER_API_KEY`) é verificada no `onRequest`, antes de qualquer outra coisa, inclusive em rotas desconhecidas; o corpo chega como texto e é validado por `parsePurchaseBody` (qualquer falha → `422 invalid_request`); toda resposta é JSON (`sendJson`, `application/json; charset=utf-8`), com códigos de erro em `PARTNER_ERRORS`. A compra chama `purchaseTicket` com `buyer: { email }` e `channel: 'partner'` (o ingresso não fica vinculado a contas). Novas rotas de parceiro entram em `registerPartnerRoutes`; respostas seguem `toPartnerEvent`/`toPartnerTicket`. Testes: `tests/helpers/partner.ts` (`partner(app, method, url, body?, key?)`, `PARTNER_KEY`).
- **Check-in** (`src/checkin/`): `checkInTicket(db, eventId, rawCode)` é o único caminho de check-in; aplica a lista ordenada de R10 (`CHECKIN_MESSAGES`) e admite com `UPDATE … WHERE status = 'confirmed' AND checked_in_at IS NULL` (envio perdedor é reclassificado, nunca admite duas vezes). `checkedIn` = `tickets.checked_in_at IS NOT NULL`. A seção `checkin` (order 10) entra por `ext.managementSections`; o POST `/organizer/events/:id/check-in` usa `loadOwnedEventOr404` + `renderManagePage`. O resultado sai em `<p class="checkin-result" data-checkin-result="<outcome>">`. Testes: `tests/helpers/checkin.ts` (`checkIn`, `checkInMessage`).
- **Acerto do cancelamento** (`src/settlement/`): `settleCancelledEvent(trx, event)` roda como gancho de `ext.cancellationHooks` (`registerCancellationSettlement`), dentro da transação de `cancelEvent`, depois do evento travado e marcado `cancelled`: `confirmed → refunded` e `pending → cancelled` num único `UPDATE`, e `occupied_seats` diminui do mesmo número (fica 0). `declined` e `checked_in_at` não mudam. Não existe outro caminho para `refunded`/`cancelled`; respostas atrasadas do gateway são registradas como `ignored`.
- **Painel** (`src/dashboard/`): `loadEventMetrics(db, eventId)` calcula os seis números de R12 numa única consulta, a cada carregamento (sem cache), contando todos os canais; Vagas disponíveis = lotação − pendentes − confirmados (0 se cancelado). A seção `dashboard` (order 5, acima do check-in) entra por `ext.managementSections` (`registerDashboard`) e mostra cada número em `<dd data-metric="confirmed|pending|checkins|available|revenue|refunded">`. Testes: `tests/helpers/dashboard.ts` (`metricsOf`).
- Datas digitadas em `datetime-local` são `America/Sao_Paulo` com offset fixo `-03:00` (`src/events/time.ts`: `parseLocalDateTime`, `toLocalInputValue`, `toIsoWithOffset`).
- Testes: `tests/**/*.test.ts`, helpers em `tests/helpers/app.ts` (`buildTestApp({ extensions? })`, `resetDb`, `createUser`, `loginAs`, `cookieHeader`) e `tests/helpers/events.ts` (`createEvent`, `eventForm`, `futureLocal`).

## Fluxo de desenvolvimento (SDD)

As skills ficam em `.claude/skills/`:

1. `prd-writer` → `docs/PRD.md` (features, dependências, waves, critérios, R01–R13).
2. `spec-writer` → `docs/<Fxx-nome>/spec.md`, `plan.md` e `contract.md`.
3. `implement-feature` → implementa o plano (um commit por etapa), faz o dry run do contrato e marca a feature `implemented`.
4. `evaluate-feature` → avaliação independente contra `contract.md`, gera o relatório e marca `done` ou `changes_requested`.

As features são implementadas na ordem das waves do PRD (Seção 8): W1 F01 → W2 F02 → W3 F03 → W4 F04 → **W5 F05 + F06 (em paralelo)** → W6 F07.

## Regras do processo

Estas regras valem para todo agente e toda pessoa. Elas substituem o enunciado do desafio, que não fica no repositório.

1. **Quem implementou não avalia.** A avaliação de cada feature roda num contexto separado do implementador: um subagente novo, de contexto vazio (nunca um fork), ou outra sessão. O avaliador só usa `contract.md`, os critérios do PRD, este arquivo e o comportamento observável do produto.
2. **Relatórios imutáveis.** Cada avaliação gera um relatório novo em `docs/<Fxx-nome>/reports/<YYYYMMDD-HHMMSS>-eval.md`, com: data, commit avaliado (sha completo), ferramenta e modelo usados, e o veredito de cada item do contrato com evidência (saída de comando, resposta HTTP ou screenshot). O relatório entra num único commit e nunca é alterado (`git log --format="%h %ad" --date=iso -- <relatório>` mostra um único commit). Ninguém além do avaliador cria ou edita arquivos em `reports/`.
3. **Ciclo implementar → avaliar → corrigir.** Item reprovado volta para correção (`implement-feature` em modo de correção, com o relatório como entrada) e para uma nova avaliação, por um avaliador novo, até o relatório mais recente da feature aprovar todos os itens. Nunca altere `contract.md` ou o PRD para fazer um item passar.
4. **Estado do projeto.** [`project-state.json`](project-state.json) é a memória entre sessões: para cada feature, `status` (`pending` → `specified` → `in_progress` → `implemented` → `changes_requested` → `done`) e `latestReport` (caminho do relatório mais recente). O implementador marca no máximo `implemented`; só o avaliador marca `done` e preenche `latestReport`. Na entrega, todas as features estão `done` e todos os caminhos existem.
5. **Wave paralela.** A Wave 5 (F05 e F06) é implementada ao mesmo tempo, cada feature na sua branch e worktree (`feat/F05-check-in`, `feat/F06-acerto-do-cancelamento`), com ambientes isolados (`COMPOSE_PROJECT_NAME`/`WEB_PORT`), e integrada à `main` por PRs. A prova é a lista de commits dos PRs: o primeiro commit de cada PR é anterior ao último commit do outro. Os links dos PRs ficam no README. Conflitos de merge são resolvidos no PR.
6. **Gates na `main`.** `./scripts/gates.sh` passa na `main` depois de cada merge. Depois do último merge, rode o roteiro completo (todos os critérios do PRD, inclusive os cross-feature) contra a `main`, a partir de um clone limpo: é quando as features se encontram que as falhas aparecem. Teste de concorrência que passa uma vez não prova nada: repita a rajada em eventos novos.
7. **README obrigatório.** O `README.md` mantém as seções: Como rodar (pré-requisitos e comandos de subir, derrubar e gates), Endereços (`$WEB`, `$API`), Credenciais (Organizador A, Organizador B, Participante da seed, chave de parceiro), Mapa dos artefatos (PRD, pasta de cada feature com spec, plano, contrato e relatórios, arquivo de estado, `AGENTS.md`, links dos PRs da wave paralela) e Decisões (a stack e por quê, como R07 foi garantida sob concorrência, como a resposta assíncrona do gateway foi implementada, como a avaliação foi isolada do implementador).
8. **Commits.** Um por etapa do plano; mensagens `feat(Fxx): …`, `fix(Fxx): …`, `eval(Fxx): …`, `docs(Fxx): …`, `chore: …`; adicione arquivos explicitamente (nunca `git add -A`/`git add .`).

## Mapa dos artefatos

| Artefato | Caminho |
|---|---|
| PRD | [`docs/PRD.md`](docs/PRD.md) |
| Features (spec, plano, contrato, relatórios) | `docs/F01-fundacao-harness-e-contas/`, `docs/F02-gestao-de-eventos-e-vitrine/`, `docs/F03-compra-de-ingressos-e-gateway-simulado/`, `docs/F04-api-de-parceiros/`, `docs/F05-check-in/`, `docs/F06-acerto-do-cancelamento/`, `docs/F07-painel-do-evento/` (cada uma com `spec.md`, `plan.md`, `contract.md` e `reports/`) |
| Estado do projeto | [`project-state.json`](project-state.json) |
| Skills do fluxo SDD | `.claude/skills/` |
| Harness | `scripts/up.sh`, `scripts/down.sh`, `scripts/gates.sh`, `docker-compose.yml`, `Dockerfile`, `docker/entrypoint.sh` |
| Código | `src/` (app), `src/db/migrations/` (schema), `src/seed/` (seed), `tests/` (testes) |
| README | [`README.md`](README.md) |
