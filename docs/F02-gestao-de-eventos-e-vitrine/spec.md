# Spec Técnica: F02. Gestão de Eventos e Vitrine

**Complexidade:** medium

## 1. Visão Técnica

**O quê:** o ciclo de vida do evento e as duas faces dele. Para o organizador: lista dos próprios eventos, criação, página de gestão com URL própria (`/organizer/events/{id}`), edição, publicação e cancelamento, com posse verificada a cada requisição. Para o público: a vitrine (`/`) com eventos publicados e não cancelados e a página pública do evento (`/events/{id}`). A F02 cria a tabela `events`, incluindo o contador `occupied_seats`, que a F03 vai manter, e a validação "lotação ≥ vagas ocupadas" (R03/R05).

**Por quê:** todas as features seguintes giram em torno do evento. A F02 precisa entregar não só as telas, mas **pontos de extensão** estáveis. Seções na página de gestão (check-in da F05, painel da F07), seções na página pública (compra da F03) e hooks de cancelamento que rodam na mesma transação do cancelamento (acerto de ingressos da F06). Com isso, F05 e F06, que serão feitas em paralelo, não precisam editar os mesmos arquivos da F02.

**Escopo:**

**Incluído:**
- Migration `0002_events` e tipos `EventsTable`.
- Validação do formulário de evento (R01) e conversão de `datetime-local` com offset fixo `-03:00`.
- Serviço de eventos: criar, editar (com lock da linha e checagem de vagas ocupadas), publicar, cancelar (rodando os hooks de cancelamento na mesma transação).
- Registro de extensões (`EventExtensions`): `managementSections`, `publicEventSections`, `cancellationHooks`.
- Rotas do organizador: lista, novo, criar, gestão, editar, publicar, cancelar, todas atrás de `requireOrganizer` e com posse (R13).
- Vitrine `/` e página pública `/events/{id}`.
- Remoção das páginas provisórias da F01 (`/organizer/events` provisória e a vitrine vazia).
- Helper de teste `createEvent` para as features seguintes.
- Atualização do `AGENTS.md` (convenções: pontos de extensão).

**Excluído:**
- Compra, vagas disponíveis na página pública e "Ingressos esgotados" (F03, via `publicEventSections`).
- Manutenção de `occupied_seats` (F03): a F02 só lê o contador e o protege com `CHECK`.
- Listagem para parceiros (F04), check-in (F05), acerto dos ingressos no cancelamento (F06), painel (F07).

**Contratos de entrada (Consome):** a F02 não consome dados de outras features. Usa da F01 `request.user`, `requireOrganizer`, `setFlash`, `newId`, `formatMoney`, `formatDateTime`, layout e helpers de teste (dependência de infraestrutura, aresta F01→F02, critério XF01).

**Contratos de saída (Provê):**
- Registros de evento (`events`: id, organizer_id, name, starts_at, venue, capacity, price_cents, status, occupied_seats) → F03, F04, F05, F06, F07.
- Funções de leitura: `findOwnedEvent(db, id, organizerId)`, `findPublicEvent(db, id)`, `listShowcaseEvents(db)`, `toIsoWithOffset(date)`.
- Vitrine e página pública com `publicEventSections` → F03.
- Página de gestão com `managementSections`, `renderManagePage(...)` e `loadOwnedEventOr404(...)` → F05, F07.
- Ação de cancelar com `cancellationHooks` na mesma transação → F06.
- Validação da mudança de lotação contra `occupied_seats` → F03 (XF04).

## 2. Impacto na Arquitetura

Componentes novos: `src/events/*`, `src/views/events/*`, `src/views/organizer/*`, `src/db/migrations/0002_events.ts`.
Modificados: `src/app.ts` (cria as extensões e registra rotas), `src/db/schema.ts`, `src/db/migrations/index.ts`, `AGENTS.md`, `tests/helpers/`.
Removidos: `src/routes/home.ts`, `src/organizer/placeholder.ts`, `src/views/organizer/events-placeholder.ejs` (substituídos).

```mermaid
graph TD
    ORG["Organizador"] --> OR["src/events/organizer-routes.ts"]
    VIS["Visitante / Participante"] --> PR["src/events/public-routes.ts"]
    OR --> GUARD["requireOrganizer + loadOwnedEventOr404"]
    OR --> SVC["src/events/service.ts"]
    PR --> REPO["src/events/repository.ts"]
    SVC --> REPO
    SVC -->|"cancelEvent: mesma transação"| HOOKS["ext.cancellationHooks (F06)"]
    OR --> MP["renderManagePage"]
    MP --> MS["ext.managementSections (F05, F07)"]
    PR --> PS["ext.publicEventSections (F03)"]
    REPO --> DB[("events")]
```

**Fluxo de edição (R03):** `updateEvent` abre a transação → `SELECT … FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE` → rejeita se `cancelled` → rejeita se `capacity < occupied_seats` → `UPDATE`. O lock garante que uma compra concorrente (F03, que incrementa `occupied_seats` na mesma linha) não passe entre a checagem e a atualização. O `CHECK (occupied_seats <= capacity)` do banco é a última linha de defesa.

**Fluxo de cancelamento (R11):** `cancelEvent` abre a transação → `SELECT … FOR UPDATE` → exige `published` → `UPDATE status='cancelled', cancelled_at=now()` → executa cada `cancellationHook(trx, event)` em ordem → commit. Se um hook lançar erro, tudo é desfeito e o evento continua `published`.

## 3. Decisões Técnicas

| Decisão | Abordagem escolhida | Alternativa considerada | Trade-off |
|---|---|---|---|
| D1 Extensão por outras features | `EventExtensions` criado em `buildApp` e passado às funções `register*` de cada feature: `managementSections`, `publicEventSections`, `cancellationHooks` | Cada feature edita rotas e templates da F02 | F05 e F06 em paralelo só tocam arquivos próprios mais uma linha em `app.ts`; exige um pouco de indireção |
| D2 Fuso do `datetime-local` | Offset fixo `-03:00` (`America/Sao_Paulo`, sem horário de verão desde 2019); `starts_at` em `timestamptz` | Calcular o offset com `Intl` | Simples e determinístico; se a regra de fuso mudar, ajusta-se um ponto só (`src/events/time.ts`) |
| D3 Vagas ocupadas | Coluna `occupied_seats` no evento, com `CHECK (occupied_seats BETWEEN 0 AND capacity)` | Contar ingressos a cada leitura | Permite à F03 ocupar a vaga com um `UPDATE` condicional atômico (R07) e à F02 validar a lotação sem `JOIN`; exige que F03/F06 mantenham o contador |
| D4 Concorrência na edição | `SELECT … FOR UPDATE` na linha do evento dentro da transação | `UPDATE … WHERE occupied_seats <= $capacity` | Mensagem de erro com o N exato de ocupadas; serializa edição e compra no mesmo evento (volume baixo) |
| D5 Rotas de ação | `POST /organizer/events/{id}/edit`, `/publish`, `/cancel` (formulários HTML) | Métodos PUT/DELETE com override | Funciona com formulários simples e `curl` |
| D6 Erros de estado | `409` com `error.ejs` (`Evento cancelado não pode ser alterado`, `Só rascunhos podem ser publicados`, `Só eventos publicados podem ser cancelados`) | Redirecionar com flash | Resposta verificável por status HTTP; nada muda no banco |
| D7 Posse | Toda rota `/organizer/events/{id}*` carrega o evento com `WHERE id = $1 AND organizer_id = $2`; ausente → `404 Evento não encontrado`, sem nenhum dado do evento | Checar dono depois de carregar | Evento alheio é indistinguível de inexistente (R13) |
| D8 Preço | Aceita `100`, `100,00`, `100.00` (regex `^\d{1,6}([.,]\d{1,2})?$`), converte para centavos inteiros sem ponto flutuante | Aceitar separador de milhar | Sem ambiguidade entre `.` decimal e de milhar; `1.234,56` não é aceito (documentado) |
| D9 Erros de formulário | Lista com todas as mensagens acima do formulário (`<ul class="error">`), mantendo os valores digitados, status `422` | Só a primeira mensagem | O organizador corrige tudo de uma vez; o contrato verifica cada mensagem por `grep` |

**Suposições registradas:**
- A vitrine lista todos os eventos publicados e não cancelados, inclusive os que já começaram (R02 não filtra por data); ordem crescente de `starts_at`.
- Editar exige data futura mesmo que a data não tenha mudado (R01: "ao criar e ao editar").
- Um evento publicado pode ser editado (nome, data, local, lotação, preço); só o cancelado é imutável.
- A mensagem de sucesso do cancelamento na F02 é `Evento cancelado`; a F06 pode complementá-la.

## 4. Visão dos Componentes

**Backend:**

| Caminho | Novo/Modificado | Propósito | Responsabilidades |
|---|---|---|---|
| `src/db/migrations/0002_events.ts` | Novo | Schema | cria `events` (Seção 6) |
| `src/db/migrations/index.ts` | Modificado | Registro | adiciona `0002_events` |
| `src/db/schema.ts` | Modificado | Tipos | `EventsTable`, `EventStatus`; `Database.events` |
| `src/events/time.ts` | Novo | Fuso | `parseLocalDateTime('2026-12-05T21:00')` → `Date` (-03:00); `toLocalInputValue(date)` → `'2026-12-05T21:00'`; `toIsoWithOffset(date)` → `'2026-12-05T21:00:00-03:00'` |
| `src/events/validation.ts` | Novo | Validação (R01) | `parseEventForm(body, now)` → `{ ok: true, data } \| { ok: false, errors: string[] }`; `parsePriceToCents` |
| `src/events/repository.ts` | Novo | Consultas | `listOrganizerEvents`, `findOwnedEvent`, `findPublicEvent`, `listShowcaseEvents`, `insertEvent` |
| `src/events/service.ts` | Novo | Regras | `createEvent`, `updateEvent`, `publishEvent`, `cancelEvent`; erros tipados `EventActionError` (`not_found`, `cancelled`, `not_draft`, `not_published`, `capacity_below_occupied`) |
| `src/events/extensions.ts` | Novo | Pontos de extensão | `createEventExtensions()`; tipos `ManagementSection`, `PublicEventSection`, `CancellationHook` |
| `src/events/manage-page.ts` | Novo | Página de gestão | `loadOwnedEventOr404(db, request, reply)`; `renderManagePage({ reply, request, db, ext, event, status?, errors?, values?, sectionData? })` |
| `src/events/organizer-routes.ts` | Novo | Rotas do organizador | lista, novo, criar, gestão, editar, publicar, cancelar |
| `src/events/public-routes.ts` | Novo | Rotas públicas | `GET /` (vitrine), `GET /events/:id` |
| `src/events/labels.ts` | Novo | Rótulos | `eventStatusLabel`: `draft`→`Rascunho`, `published`→`Publicado`, `cancelled`→`Cancelado` |
| `src/app.ts` | Modificado | Wiring | cria `ext = createEventExtensions()`, passa para `registerEventOrganizerRoutes(app, db, ext)` e `registerEventPublicRoutes(app, db, ext)`; remove os registros provisórios |
| `src/routes/home.ts`, `src/organizer/placeholder.ts` | Removido | — | substituídos pelas rotas acima |

**Views:**

| Caminho | Novo/Modificado | Propósito |
|---|---|---|
| `src/views/home.ejs` | Modificado | vitrine: cartões com nome, data/hora, local, preço e link `/events/{id}` |
| `src/views/events/public.ejs` | Novo | página pública: nome, data/hora, local, preço + `publicEventSections` |
| `src/views/organizer/events-list.ejs` | Novo | tabela Nome, Data, Status, Lotação, Preço + `Novo evento` |
| `src/views/organizer/event-new.ejs` | Novo | formulário de criação |
| `src/views/organizer/event-form.ejs` | Novo (partial) | campos `name`, `startsAt`, `venue`, `capacity`, `price` |
| `src/views/organizer/event-manage.ejs` | Novo | cabeçalho com nome e status, detalhes (data, local, lotação, preço, vagas ocupadas), formulário de edição `action="/organizer/events/{id}/edit"` (ou `Evento cancelado — edição indisponível`, sem o formulário), formulário `action="/organizer/events/{id}/publish"` com botão `Publicar` (só rascunho), formulário `action="/organizer/events/{id}/cancel"` com botão `Cancelar evento` e confirmação do navegador `Cancelar este evento? Esta ação é irreversível.` (só publicado), `managementSections` |
| `src/views/organizer/events-placeholder.ejs` | Removido | — |

**Testes:**

| Caminho | Novo/Modificado | Propósito |
|---|---|---|
| `tests/helpers/events.ts` | Novo | `createEvent(db, { organizerId, status?, capacity?, priceCents?, startsAt?, occupiedSeats? })`, `futureLocal(days)` → string `datetime-local` |
| `tests/events/*.test.ts` | Novo | ver Seção 7 |

**Pontos de extensão (interfaces):**
- `ManagementSection { id: string; order: number; template: string; load(ctx: { db, request, event }): Promise<Record<string, unknown>> }`. O template é renderizado na página de gestão com `{ event, ...data, ...sectionData[id] }`.
- `PublicEventSection` com o mesmo formato, renderizada na página pública.
- `CancellationHook = (trx: Tx, event: EventRow) => Promise<void>`, que roda dentro da transação de `cancelEvent`, depois do `UPDATE` de status.

**`AGENTS.md`:** acrescentar em "Convenções de código" como usar as extensões (`ext.managementSections.push(...)`, `ext.publicEventSections.push(...)`, `ext.cancellationHooks.push(...)`) e os helpers `loadOwnedEventOr404`/`renderManagePage`.

## 5. Contratos de API

Formulários `application/x-www-form-urlencoded`. Todas as rotas `/organizer/*` usam `requireOrganizer` (visitante → `302 /login`; participante → `403 Acesso restrito a organizadores`).

| Método | Caminho | Sucesso | Falhas |
|---|---|---|---|
| GET | `/organizer/events` | `200` lista dos eventos do organizador logado | — |
| GET | `/organizer/events/new` | `200` formulário | — |
| POST | `/organizer/events` | `302 Location: /organizer/events/{id}`, flash `Evento criado como rascunho` | `422` formulário com erros |
| GET | `/organizer/events/{id}` | `200` página de gestão | `404 Evento não encontrado` (alheio/inexistente) |
| POST | `/organizer/events/{id}/edit` | `302 Location: /organizer/events/{id}`, flash `Evento atualizado` | `422` gestão com erros; `404`; `409 Evento cancelado não pode ser alterado` |
| POST | `/organizer/events/{id}/publish` | `302`, flash `Evento publicado` | `404`; `409 Evento cancelado não pode ser alterado` (cancelado); `409 Só rascunhos podem ser publicados` (já publicado) |
| POST | `/organizer/events/{id}/cancel` | `302`, flash `Evento cancelado` | `404`; `409 Evento cancelado não pode ser alterado` (já cancelado); `409 Só eventos publicados podem ser cancelados` (rascunho); `500 Não foi possível cancelar o evento. Tente novamente.` (hook falhou, rollback) |
| GET | `/` | `200` vitrine | — |
| GET | `/events/{id}` | `200` página pública | `404 Evento não disponível` (rascunho, cancelado ou inexistente) |

**Campos de criação/edição:**

| Campo | Exemplo | Validação | Mensagem |
|---|---|---|---|
| `name` | `Jazz no Porão` | trim, 1–120 | `Campo obrigatório` / `O nome deve ter no máximo 120 caracteres` |
| `startsAt` | `2026-12-05T21:00` | formato `YYYY-MM-DDTHH:mm`, data válida, > agora | `Data e hora inválidas` / `A data de início precisa estar no futuro` |
| `venue` | `Bar do Zé` | trim, 1–200 | `Campo obrigatório` / `O local deve ter no máximo 200 caracteres` |
| `capacity` | `2` | inteiro (regex `^\d+$`), 1–100000 | `A lotação deve ser um número inteiro maior ou igual a 1` / `A lotação máxima é 100000` |
| `price` | `100,00` | regex de D8, > 0, ≤ 100000,00 | `O preço deve ser maior que zero` (vazio, inválido ou ≤ 0) / `O preço máximo é R$ 100.000,00` |

Na edição, uma checagem a mais roda depois da validação: `capacity < occupied_seats` → `A lotação não pode ser menor que as vagas ocupadas (N)`.

Exemplo: `name=Jazz+no+Por%C3%A3o&startsAt=2027-01-10T21%3A00&venue=Bar&capacity=2&price=100%2C00` → `302 Location: /organizer/events/evt_k3f9q2m7xw4a`.

## 6. Modelo de Dados

**Tabela: `events`**

| Coluna | Tipo | Nulo | Padrão | Descrição |
|---|---|---|---|---|
| `id` | `text` | não | — | `evt_` + 12 caracteres |
| `organizer_id` | `text` | não | — | dono (FK `users`) |
| `name` | `text` | não | — | 1–120 |
| `starts_at` | `timestamptz` | não | — | início |
| `venue` | `text` | não | — | 1–200 |
| `capacity` | `integer` | não | — | 1–100000 |
| `price_cents` | `integer` | não | — | preço vigente, 1–10000000 |
| `status` | `text` | não | `'draft'` | `draft`, `published`, `cancelled` |
| `occupied_seats` | `integer` | não | `0` | ingressos pendentes + confirmados (mantido pela F03/F06) |
| `created_at` | `timestamptz` | não | `now()` | — |
| `updated_at` | `timestamptz` | não | `now()` | — |
| `published_at` | `timestamptz` | sim | — | — |
| `cancelled_at` | `timestamptz` | sim | — | — |

**Índices e restrições:**

| Nome | Tipo | Definição | Propósito |
|---|---|---|---|
| `events_pkey` | PRIMARY KEY | `id` | — |
| `events_organizer_id_fkey` | FOREIGN KEY | `organizer_id REFERENCES users(id)` | — |
| `events_status_check` | CHECK | `status IN ('draft','published','cancelled')` | ciclo de vida |
| `events_capacity_check` | CHECK | `capacity BETWEEN 1 AND 100000` | R01 |
| `events_price_check` | CHECK | `price_cents BETWEEN 1 AND 10000000` | R01 |
| `events_occupied_check` | CHECK | `occupied_seats >= 0 AND occupied_seats <= capacity` | R03/R07 no banco |
| `events_name_check`, `events_venue_check` | CHECK | tamanhos | — |
| `events_organizer_idx` | btree | `(organizer_id, starts_at)` | lista do organizador |
| `events_showcase_idx` | btree parcial | `(starts_at) WHERE status = 'published'` | vitrine e API |

**Migration `0002_events` (SQL equivalente):**
```sql
CREATE TABLE events (
  id text PRIMARY KEY,
  organizer_id text NOT NULL REFERENCES users(id),
  name text NOT NULL CONSTRAINT events_name_check CHECK (char_length(name) BETWEEN 1 AND 120),
  starts_at timestamptz NOT NULL,
  venue text NOT NULL CONSTRAINT events_venue_check CHECK (char_length(venue) BETWEEN 1 AND 200),
  capacity integer NOT NULL CONSTRAINT events_capacity_check CHECK (capacity BETWEEN 1 AND 100000),
  price_cents integer NOT NULL CONSTRAINT events_price_check CHECK (price_cents BETWEEN 1 AND 10000000),
  status text NOT NULL DEFAULT 'draft' CONSTRAINT events_status_check CHECK (status IN ('draft','published','cancelled')),
  occupied_seats integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  cancelled_at timestamptz,
  CONSTRAINT events_occupied_check CHECK (occupied_seats >= 0 AND occupied_seats <= capacity)
);
CREATE INDEX events_organizer_idx ON events (organizer_id, starts_at);
CREATE INDEX events_showcase_idx ON events (starts_at) WHERE status = 'published';
```

## 7. Estratégia de Testes

| Arquivo | Tipo | Alvo |
|---|---|---|
| `tests/events/time.test.ts` | Unitário | conversões de fuso |
| `tests/events/validation.test.ts` | Unitário | `parseEventForm`, `parsePriceToCents` |
| `tests/events/create.test.ts` | Integração | lista, novo, criar |
| `tests/events/edit.test.ts` | Integração | edição, lotação × ocupadas, preço |
| `tests/events/lifecycle.test.ts` | Integração | publicar, cancelar, hooks |
| `tests/events/ownership.test.ts` | Integração | R13 e guardas em todas as rotas |
| `tests/events/showcase.test.ts` | Integração | vitrine e página pública |

**Funções de teste:**

| Teste | Descrição | Asserções | Critério |
|---|---|---|---|
| `parseLocalDateTime uses -03:00` | `2026-12-05T21:00` | `toISOString()` = `2026-12-06T00:00:00.000Z`; `toIsoWithOffset` = `2026-12-05T21:00:00-03:00` | suporte |
| `parsePriceToCents accepts comma and dot` | `100`, `100,00`, `100.5`, `0,01` | 10000, 10000, 10050, 1 | F02-AC01, AC03 |
| `parseEventForm rejects invalid values` | capacidade 0/1.5/abc, preço 0/abc, nome vazio | mensagens exatas | F02-AC03 |
| `organizer creates draft event` | POST válido | `302` para a gestão; linha `draft`, `price_cents=10000`, dono correto; aparece na lista | F02-AC01, XF01 |
| `create rejects past start date` | ontem | `422`, `A data de início precisa estar no futuro`, nada salvo | F02-AC02 |
| `create keeps typed values on error` | erro de lotação | `value="Nome digitado"` | suporte |
| `edit rejects past start date` | edição para ontem | `422`, mensagem, `starts_at` inalterado | F02-AC02 |
| `capacity can be lowered and raised without tickets` | 2→1→3 | persistido | F02-AC06 |
| `capacity below occupied seats is rejected` | `occupied_seats=2` (setado no banco), capacidade 1 | `422`, `A lotação não pode ser menor que as vagas ocupadas (2)`; capacidade 2 aceita | R03 (base do XF04) |
| `price change shows in showcase` | 100,00→150,00 | vitrine com `R$ 150,00`; `price_cents=15000` | F02-AC07 |
| `publish moves draft to showcase` | publicar | vitrine contém o nome; `/events/{id}` `200` | F02-AC04 |
| `publish twice is rejected` | publicar publicado | `409`, `Só rascunhos podem ser publicados` | suporte |
| `cancel published event` | cancelar | status `cancelled`; fora da vitrine; gestão mostra `Evento cancelado — edição indisponível` e nenhum form de edição | F02-AC08 |
| `cancelled event rejects edit, publish and cancel` | POSTs repetidos | `409`, `Evento cancelado não pode ser alterado`, dados inalterados | F02-AC08 |
| `draft cannot be cancelled` | cancelar rascunho | `409`, `Só eventos publicados podem ser cancelados`; botão ausente na gestão | F02-AC08 |
| `cancellation hooks run in the same transaction` | hook que grava algo | o efeito do hook e o status `cancelled` são vistos juntos | suporte F06 |
| `failing hook rolls back cancellation` | hook que lança | `500`, `Não foi possível cancelar o evento. Tente novamente.`; evento `published` | suporte F06-AC06 |
| `management sections render in order` | duas seções de teste | aparecem na gestão na ordem de `order` | suporte F05/F07 |
| `public sections render on event page` | seção de teste | aparece em `/events/{id}` | suporte F03 |
| `management page per event` | dois eventos | URLs distintas; botões conforme o status | F02-AC05 |
| `other organizer sees nothing` | B na lista, na gestão e nos POSTs de A | lista sem o evento; `404 Evento não encontrado` sem o nome; dados inalterados | F02-AC09 |
| `visitor and participant cannot reach management` | GET/POST de gestão | `302 /login` / `403`, sem o nome | F02-AC10, XF01 |
| `showcase hides drafts and cancelled` | rascunho, publicado, cancelado | só o publicado; `/events/{id}` `404 Evento não disponível` para os outros | F02-AC04 |
| `showcase shows name, date, venue and price` | publicado | `dd/mm/aaaa hh:mm`, local, `R$ 100,00` | F02-AC04 |

Critérios cross-feature: **XF01 [F01→F02]** pertence a este contrato (sessão de organizador aceita, participante `403`, visitante `302` em todas as rotas da F02). Os outros critérios que citam a F02 pertencem a quem consome: XF03 e XF04 (F03), XF05 (F04), XF07 (F05), XF10 (F06), XF13 (F07).
