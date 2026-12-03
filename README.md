# Catraca

Venda de ingressos para eventos pequenos — shows em bar, workshops, meetups. Participantes compram na vitrine, organizadores operam os próprios eventos (edição, publicação, cancelamento, check-in e painel) e parceiros vendem pela API. MVP construído por agentes, com spec, plano e contrato por feature e avaliação independente de cada uma.

## Como rodar

**Pré-requisitos:** Linux ou macOS com Docker (Compose v2), Git e Node.js LTS. Nada mais: banco, aplicação e testes rodam em containers, e o gateway de pagamento é simulado (nenhuma chave de pagamento é necessária).

| O quê | Comando |
|---|---|
| Subir (build, banco, migrations, seed e app) | `./scripts/up.sh` |
| Derrubar tudo que a subida iniciou | `./scripts/down.sh` |
| Derrubar e apagar os dados | `./scripts/down.sh --volumes` |
| Gates (lint + typecheck + testes automatizados) | `./scripts/gates.sh` |

Também disponíveis como `npm run up`, `npm run down` e `npm run gates`. A seed roda a cada subida e é idempotente.

Para rodar um segundo ambiente isolado (ex.: em outra worktree), use `COMPOSE_PROJECT_NAME=catraca-alt WEB_PORT=3100 ./scripts/up.sh` (e as mesmas variáveis no `down`).

## Endereços

| | Endereço |
|---|---|
| Produto (`$WEB`) | http://localhost:3000 |
| API de parceiros (`$API`) | http://localhost:3000 (rotas em `/api/partner`) |
| Saúde | http://localhost:3000/health |

## Credenciais

Contas criadas pela seed (senha de todas: `catraca123`):

| Papel | E-mail |
|---|---|
| Organizador A | `org.a@catraca.dev` |
| Organizador B | `org.b@catraca.dev` |
| Participante da seed | `participante@catraca.dev` |

Chave de parceiro (cabeçalho `X-Api-Key`): `catraca-partner-key`

## Mapa dos artefatos

| Artefato | Onde |
|---|---|
| PRD (features, dependências, waves, critérios, regras R01–R13) | [`docs/PRD.md`](docs/PRD.md) |
| F01 · Fundação, Harness e Contas | [`docs/F01-fundacao-harness-e-contas/`](docs/F01-fundacao-harness-e-contas/) |
| F02 · Gestão de Eventos e Vitrine | [`docs/F02-gestao-de-eventos-e-vitrine/`](docs/F02-gestao-de-eventos-e-vitrine/) |
| F03 · Compra de Ingressos e Gateway Simulado | [`docs/F03-compra-de-ingressos-e-gateway-simulado/`](docs/F03-compra-de-ingressos-e-gateway-simulado/) |
| F04 · API de Parceiros | [`docs/F04-api-de-parceiros/`](docs/F04-api-de-parceiros/) |
| F05 · Check-in | [`docs/F05-check-in/`](docs/F05-check-in/) |
| F06 · Acerto do Cancelamento | [`docs/F06-acerto-do-cancelamento/`](docs/F06-acerto-do-cancelamento/) |
| F07 · Painel do Evento | [`docs/F07-painel-do-evento/`](docs/F07-painel-do-evento/) |
| Estado do projeto | [`project-state.json`](project-state.json) |
| Verificação final (roteiro completo na `main`, 78 critérios) | [`docs/verificacao-final.md`](docs/verificacao-final.md) |
| Porta de entrada dos agentes | [`AGENTS.md`](AGENTS.md) (o [`CLAUDE.md`](CLAUDE.md) aponta para ele) |
| Skills do fluxo SDD | [`.claude/skills/`](.claude/skills/) |

Cada pasta de feature contém `spec.md` (decisões técnicas), `plan.md` (etapas), `contract.md` (itens que o avaliador exercita) e `reports/` (relatórios de avaliação, imutáveis).

### PRs da wave paralela (Wave 5: F05 + F06)

As duas features foram implementadas ao mesmo tempo, cada uma na sua branch e worktree, com ambientes isolados (`catraca-f05`/3105 e `catraca-f06`/3106), e integradas à `main` por PR:

| Feature | PR | Branch | Commits (UTC) |
|---|---|---|---|
| F05 · Check-in | [#1](https://github.com/rylphs/mba-ia-desafio-catraca/pull/1) | `feat/F05-check-in` | 15:41 → 15:57 |
| F06 · Acerto do Cancelamento | [#2](https://github.com/rylphs/mba-ia-desafio-catraca/pull/2) | `feat/F06-acerto-do-cancelamento` | 15:43 → 15:58 |

O primeiro commit de cada PR é anterior ao último commit do outro (lista de commits na aba *Commits* de cada PR). Os conflitos de integração (`src/app.ts`, `AGENTS.md`) foram resolvidos no PR #2, num commit de merge; `./scripts/gates.sh` passou na `main` depois de cada merge.

## Decisões

- **Stack:** Node.js 24 LTS + TypeScript, Fastify 5 com páginas renderizadas no servidor (EJS), PostgreSQL 16 via Kysely, Docker Compose. Motivo: a máquina do avaliador tem apenas Node.js e Docker, então um único runtime (Node) cobre servidor, scripts e testes, e o resto roda em containers; HTML renderizado no servidor com formulários simples torna cada comportamento verificável por `curl`; Kysely dá SQL explícito e tipado, com o controle de transações e locks que a regra de lotação exige.
- **R07 sob concorrência:** a compra ocupa a vaga com um único `UPDATE events SET occupied_seats = occupied_seats + 1 WHERE id = $1 AND status = 'published' AND occupied_seats < capacity RETURNING price_cents`, na mesma transação que insere o ingresso. O Postgres serializa as escritas na linha do evento: cada compra concorrente reavalia a condição sobre o valor já gravado pela anterior, então a lotação nunca é ultrapassada; zero linhas afetadas significa `Ingressos esgotados`/`sold_out`. O `CHECK (occupied_seats <= capacity)` da tabela é a última linha de defesa. A vitrine e a API de parceiros chamam o mesmo serviço (`purchaseTicket`). Prova: o teste dos gates dispara 30 compras simultâneas num evento de 5 lugares, em 20 rodadas com eventos novos, e exige exatamente 5 sucessos por rodada.
- **Resposta assíncrona do gateway:** a compra responde na hora com o ingresso `pending`; na mesma transação, o gateway simulado sorteia o resultado e o atraso pela tabela de cartões e grava a resposta agendada em `payment_attempts` (com `due_at`). Um worker no processo da aplicação consulta a cada 250 ms as tentativas vencidas (`FOR UPDATE SKIP LOCKED`, uma por transação) e as aplica só se o ingresso ainda estiver `pending`: aprovado → `confirmed`; recusado → `declined` e a vaga é liberada. Como as respostas ficam no banco, sobrevivem ao fim da requisição e a reinícios; uma resposta para um ingresso já cancelado/estornado é ignorada e registrada em log. `GATEWAY_DELAY_SCALE` encurta os atrasos apenas nos testes automatizados.
- **Avaliação isolada do implementador:** cada feature é avaliada pela skill `evaluate-feature` num subagente novo, de contexto vazio, que só recebe o contrato, o PRD e o `AGENTS.md`, sobe o ambiente do zero, exercita cada item e grava um relatório imutável com commit, ferramenta, modelo e evidências (detalhes em [`AGENTS.md`](AGENTS.md#regras-do-processo)).
